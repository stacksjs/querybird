import type { Subprocess } from 'bun'
import { createConnection, createServer } from 'node:net'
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
export function buildSshArgs(spec: SshTunnelSpec, localPort: number): string[] {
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
    '-o', 'BatchMode=yes',
    '-o', spec.hostKeyFingerprint ? 'StrictHostKeyChecking=yes' : 'StrictHostKeyChecking=accept-new',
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

async function waitForPort(port: number, proc: Subprocess<'ignore', 'pipe', 'pipe'>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let exited = false
  let exitCode = 0
  void proc.exited.then((code) => {
    exited = true
    exitCode = code
  })

  while (Date.now() < deadline) {
    if (exited) {
      const stderr = await new Response(proc.stderr).text().catch(() => '')
      throw new EngineFailure({
        message: stderr.trim() || `SSH tunnel closed immediately (exit ${exitCode}).`,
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
    await Bun.sleep(100)
  }
  throw new EngineFailure({ message: 'SSH tunnel did not become ready in time.', code: 'SSH_TIMEOUT' })
}

export class SshTunnelManager {
  private tunnels = new Map<string, { proc: Subprocess<'ignore', 'pipe', 'pipe'>, localPort: number, lastUsed: number }>()

  async open(spec: SshTunnelSpec): Promise<ActiveTunnel> {
    const existing = this.tunnels.get(spec.id)
    if (existing) {
      existing.lastUsed = Date.now()
      return { localHost: '127.0.0.1', localPort: existing.localPort, close: () => this.close(spec.id) }
    }

    const localPort = await pickFreePort()
    const args = buildSshArgs(spec, localPort)
    const proc = Bun.spawn(['ssh', ...args], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })

    try {
      await waitForPort(localPort, proc)
    }
    catch (error) {
      try { proc.kill('SIGKILL') }
      catch { /* ignore */ }
      throw error
    }

    this.tunnels.set(spec.id, { proc, localPort, lastUsed: Date.now() })
    void proc.exited.then(() => {
      if (this.tunnels.get(spec.id)?.proc === proc)
        this.tunnels.delete(spec.id)
    })

    return { localHost: '127.0.0.1', localPort, close: () => this.close(spec.id) }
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
