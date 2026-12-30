import type { Subprocess } from 'bun'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineFailure } from './engines/errors'

export interface SshTunnelSpec {
  id: string
  host: string
  port: number
  user: string
  auth: 'agent' | 'key' | 'password'
  identityFile?: string
  jumpHost?: string
  hostKeyFingerprint?: string
  /** Password or key passphrase from OS keychain (passed via SSH_ASKPASS, never argv). */
  secret?: string
  remoteHost: string
  remotePort: number
}

export interface ActiveTunnel {
  localHost: string
  localPort: number
  close: () => void
}

const SAFE_TOKEN = /^[A-Za-z0-9._:@/-]+$/

/** Validate SSH fields strictly so arguments can never be interpreted as ssh options or shell tokens. */
export function buildSshArgs(spec: SshTunnelSpec, localPort: number, options?: { knownHostsFile?: string }): string[] {
  for (const [label, value] of [
    ['SSH host', spec.host],
    ['SSH user', spec.user],
    ['Remote host', spec.remoteHost],
  ] as const) {
    if (!value || value.startsWith('-') || !SAFE_TOKEN.test(value))
      throw new EngineFailure({ message: `${label} contains characters that are not allowed.`, code: 'INVALID_SSH' })
  }
  if (!Number.isInteger(spec.port) || spec.port < 1 || spec.port > 65535)
    throw new EngineFailure({ message: 'SSH port must be between 1 and 65535.', code: 'INVALID_SSH' })
  if (!Number.isInteger(spec.remotePort) || spec.remotePort < 1 || spec.remotePort > 65535)
    throw new EngineFailure({ message: 'Database port must be between 1 and 65535.', code: 'INVALID_SSH' })
  if (spec.jumpHost && (spec.jumpHost.startsWith('-') || !SAFE_TOKEN.test(spec.jumpHost)))
    throw new EngineFailure({ message: 'Jump host contains characters that are not allowed.', code: 'INVALID_SSH' })
  if (spec.identityFile && spec.identityFile.startsWith('-'))
    throw new EngineFailure({ message: 'Identity file path cannot start with a hyphen.', code: 'INVALID_SSH' })

  const args = [
    '-N',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    ...(spec.secret ? [] : ['-o', 'BatchMode=yes']),
    '-o', spec.hostKeyFingerprint ? 'StrictHostKeyChecking=yes' : 'StrictHostKeyChecking=accept-new',
    ...(options?.knownHostsFile ? ['-o', `UserKnownHostsFile=${options.knownHostsFile}`] : []),
    '-p', String(spec.port),
    '-L', `127.0.0.1:${localPort}:${spec.remoteHost}:${spec.remotePort}`,
  ]
  if (spec.identityFile)
    args.push('-i', spec.identityFile, '-o', 'IdentitiesOnly=yes')
  if (spec.jumpHost)
    args.push('-J', spec.jumpHost)
  args.push(`${spec.user}@${spec.host}`)
  return args
}

function specSignature(spec: SshTunnelSpec): string {
  return JSON.stringify([
    spec.host,
    spec.port,
    spec.user,
    spec.auth,
    spec.identityFile ?? '',
    spec.jumpHost ?? '',
    spec.hostKeyFingerprint ?? '',
    spec.remoteHost,
    spec.remotePort,
    Boolean(spec.secret),
  ])
}

/** Verifies the remote host key against an expected fingerprint (SHA256:... or MD5) and returns the verified known_hosts line. */
async function verifyHostKeyFingerprint(spec: SshTunnelSpec): Promise<string> {
  const expected = spec.hostKeyFingerprint!.trim().replace(/^SHA256:/i, 'SHA256:')
  const scan = Bun.spawn(['ssh-keyscan', '-T', '5', '-p', String(spec.port), spec.host], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const scanned = await new Response(scan.stdout).text()
  const scanCode = await scan.exited
  const lines = scanned.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'))
  if (scanCode !== 0 || !lines.length)
    throw new EngineFailure({ message: `Could not read SSH host key from ${spec.host}:${spec.port} to verify fingerprint.`, code: 'SSH_HOSTKEY_FAILED' })

  const keygen = Bun.spawn(['ssh-keygen', '-lf', '-'], {
    stdin: new Blob([`${lines.join('\n')}\n`]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const fpOut = await new Response(keygen.stdout).text()
  await keygen.exited
  const fingerprints = fpOut.split(/\r?\n/).map(l => l.trim().split(/\s+/)[1]).filter(Boolean) as string[]
  const matched = fingerprints.some(fp => fp.toLowerCase() === expected.toLowerCase())
  if (!matched) {
    throw new EngineFailure({
      message: `SSH host key fingerprint mismatch for ${spec.host}:${spec.port}. Expected ${expected}, got ${fingerprints[0] ?? 'none'}.`,
      code: 'SSH_HOSTKEY_MISMATCH',
    })
  }
  return `${lines.join('\n')}\n`
}

async function pickFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer()
    server.unref()
    server.on('error', rejectPort)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolvePort(port))
    })
  })
}

const STDERR_RING_LIMIT = 4096

function drainStreamBounded(stream: ReadableStream<Uint8Array> | null | undefined, onChunk?: (text: string) => void): void {
  if (!stream)
    return
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done)
          break
        if (onChunk && value)
          onChunk(decoder.decode(value, { stream: true }))
      }
    }
    catch { /* stream closed */ }
    finally {
      try { reader.releaseLock() }
      catch { /* ignore */ }
    }
  })()
}

async function waitForPort(port: number, proc: Subprocess<'ignore', 'pipe', 'pipe'>, getStderr: () => string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let exited = false
  let exitCode = 0
  void proc.exited.then((code) => {
    exited = true
    exitCode = code
  })

  let backoffMs = 10
  while (Date.now() < deadline) {
    if (exited) {
      // Allow a brief tick for stderr drain to flush any final diagnostic bytes
      await Bun.sleep(15)
      const stderr = getStderr().trim()
      throw new EngineFailure({
        message: stderr || `SSH tunnel closed immediately (exit ${exitCode}).`,
        code: 'SSH_FAILED',
      })
    }
    const reachable = await new Promise<boolean>((resolveReach) => {
      const sock = createConnection({ host: '127.0.0.1', port })
      sock.once('connect', () => { sock.destroy(); resolveReach(true) })
      sock.once('error', () => { sock.destroy(); resolveReach(false) })
    })
    if (reachable)
      return
    await Bun.sleep(backoffMs)
    backoffMs = backoffMs < 20 ? 20 : backoffMs < 50 ? 50 : 100
  }
  throw new EngineFailure({ message: 'SSH tunnel did not become ready in time.', code: 'SSH_TIMEOUT' })
}

export class SshTunnelManager {
  private tunnels = new Map<string, { proc: Subprocess<'ignore', 'pipe', 'pipe'>, localPort: number, lastUsed: number, signature: string }>()

  async open(spec: SshTunnelSpec): Promise<ActiveTunnel> {
    const sig = specSignature(spec)
    const existing = this.tunnels.get(spec.id)
    if (existing) {
      if (existing.signature === sig) {
        existing.lastUsed = Date.now()
        return { localHost: '127.0.0.1', localPort: existing.localPort, close: () => this.close(spec.id) }
      }
      this.close(spec.id)
    }

    const localPort = await pickFreePort()
    let tempDir: string | undefined
    let knownHostsFile: string | undefined
    const env: Record<string, string | undefined> = { ...process.env }

    try {
      if (spec.hostKeyFingerprint) {
        const verifiedLines = await verifyHostKeyFingerprint(spec)
        tempDir = mkdtempSync(join(tmpdir(), 'qb-ssh-'))
        knownHostsFile = join(tempDir, 'known_hosts')
        writeFileSync(knownHostsFile, verifiedLines, { mode: 0o600 })
      }
      if (spec.secret) {
        tempDir ??= mkdtempSync(join(tmpdir(), 'qb-ssh-'))
        const askpass = join(tempDir, 'askpass.sh')
        writeFileSync(askpass, '#!/bin/sh\nprintf "%s\\n" "$QB_SSH_SECRET"\n', { mode: 0o700 })
        chmodSync(askpass, 0o700)
        env.SSH_ASKPASS = askpass
        env.SSH_ASKPASS_REQUIRE = 'force'
        env.DISPLAY = env.DISPLAY || ':0'
        env.QB_SSH_SECRET = spec.secret
      }

      const args = buildSshArgs(spec, localPort, { knownHostsFile })
      const proc = Bun.spawn(['ssh', ...args], {
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        env,
      })

      let stderrTail = ''
      drainStreamBounded(proc.stdout)
      drainStreamBounded(proc.stderr, (chunk) => {
        stderrTail = (stderrTail + chunk).slice(-STDERR_RING_LIMIT)
      })

      try {
        await waitForPort(localPort, proc, () => stderrTail)
      }
      catch (error) {
        try { proc.kill('SIGKILL') }
        catch { /* ignore */ }
        throw error
      }

      this.tunnels.set(spec.id, { proc, localPort, lastUsed: Date.now(), signature: sig })
      void proc.exited.then(() => {
        if (this.tunnels.get(spec.id)?.proc === proc)
          this.tunnels.delete(spec.id)
      })

      return { localHost: '127.0.0.1', localPort, close: () => this.close(spec.id) }
    }
    finally {
      if (tempDir)
        rmSync(tempDir, { recursive: true, force: true })
    }
  }

  close(id: string): void {
    const entry = this.tunnels.get(id)
    if (!entry)
      return
    this.tunnels.delete(id)
    try { entry.proc.kill('SIGKILL') }
    catch { /* ignore */ }
  }

  closeAll(): void {
    for (const id of [...this.tunnels.keys()])
      this.close(id)
  }

  reapIdle(maxIdleMs = 15 * 60_000): void {
    const now = Date.now()
    for (const [id, entry] of this.tunnels) {
      if (now - entry.lastUsed > maxIdleMs)
        this.close(id)
    }
  }
}
