import type { Subprocess } from 'bun'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { EngineFailure } from '../engines/errors'

const FRAME_MARKER = '\x1E'

export interface TinkerEvalResult {
  ok: boolean
  value?: unknown
  output: string[]
  error?: string
  durationMs: number
  readOnly?: boolean
}

interface PendingCall {
  resolve: (value: TinkerEvalResult) => void
  reject: (reason: Error) => void
  output: string[]
  started: number
  timer: ReturnType<typeof setTimeout>
}

/**
 * Manages one persistent `buddy tinker --serve` process per open Stacks project,
 * speaking Stacks' official record-separator (`\x1E`) JSON-lines wire protocol.
 */
class TinkerWorker {
  private proc: Subprocess<'pipe', 'pipe', 'pipe'> | null = null
  private readyPromise: Promise<void> | null = null
  private pending = new Map<string, PendingCall>()
  private buffer = ''
  private counter = 0
  private lastUsed = Date.now()

  constructor(public readonly projectPath: string) {}

  get idleMs(): number {
    return Date.now() - this.lastUsed
  }

  private async ensureStarted(): Promise<void> {
    if (this.readyPromise)
      return this.readyPromise
    const buddyPath = join(this.projectPath, 'buddy')
    if (!existsSync(buddyPath))
      throw new EngineFailure({ message: `No buddy CLI found in ${this.projectPath}.`, code: 'NO_BUDDY' })

    this.readyPromise = new Promise<void>((resolveReady, rejectReady) => {
      const timeout = setTimeout(() => {
        this.close()
        rejectReady(new EngineFailure({ message: 'Tinker session timed out while starting.', code: 'TINKER_TIMEOUT' }))
      }, 20_000)

      try {
        this.proc = Bun.spawn(['bun', buddyPath, 'tinker', '--serve'], {
          cwd: this.projectPath,
          stdin: 'pipe',
          stdout: 'pipe',
          stderr: 'pipe',
          env: { ...process.env, NO_COLOR: '1' },
        })
      }
      catch (error) {
        clearTimeout(timeout)
        this.readyPromise = null
        rejectReady(new EngineFailure({ message: `Could not launch tinker: ${(error as Error).message}`, code: 'TINKER_START' }))
        return
      }

      const reader = this.proc.stdout.getReader()
      const stderrReader = this.proc.stderr.getReader()
      const decoder = new TextDecoder()
      let settled = false

      // Continuously drain stderr so a chatty Tinker process never deadlocks on a full 64 KB pipe buffer.
      void (async () => {
        try {
          while (true) {
            const { done } = await stderrReader.read()
            if (done)
              break
          }
        }
        catch { /* stream closed */ }
        finally {
          try { stderrReader.releaseLock() }
          catch { /* ignore */ }
        }
      })()

      const pump = async (): Promise<void> => {
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done)
              break
            this.buffer += decoder.decode(value, { stream: true })
            const lines = this.buffer.split('\n')
            this.buffer = lines.pop() ?? ''
            for (const line of lines) {
              if (!line.startsWith(FRAME_MARKER))
                continue
              try {
                const frame = JSON.parse(line.slice(1)) as Record<string, unknown>
                if (frame.type === 'ready' && !settled) {
                  settled = true
                  clearTimeout(timeout)
                  resolveReady()
                  continue
                }
                this.handleFrame(frame)
              }
              catch { /* ignore malformed frame */ }
            }
          }
        }
        catch { /* stream closed */ }
        finally {
          if (!settled) {
            settled = true
            clearTimeout(timeout)
            rejectReady(new EngineFailure({ message: 'Tinker session exited before becoming ready.', code: 'TINKER_EXITED' }))
          }
          for (const [id, call] of this.pending) {
            clearTimeout(call.timer)
            call.reject(new EngineFailure({ message: 'Tinker session closed unexpectedly.', code: 'TINKER_EXITED' }))
            this.pending.delete(id)
          }
          this.readyPromise = null
          this.proc = null
        }
      }
      void pump()
    })

    return this.readyPromise
  }

  private handleFrame(frame: Record<string, unknown>): void {
    const frameId = typeof frame.id === 'string' && frame.id ? frame.id : undefined
    const matchedKey = frameId && this.pending.has(frameId) ? frameId : this.pending.keys().next().value
    const call = matchedKey ? this.pending.get(matchedKey) : undefined
    if (!call || !matchedKey)
      return
    const type = String(frame.type ?? '')
    if (type === 'stdout' || type === 'stderr' || type === 'console' || type === 'log' || type === 'dump' || type === 'query') {
      const text = typeof frame.text === 'string'
        ? frame.text
        : typeof frame.sql === 'string'
          ? `[SQL] ${frame.sql}`
          : typeof frame.message === 'string'
            ? frame.message
            : JSON.stringify(frame.value ?? frame.args ?? frame.data ?? '')
      call.output.push(type === 'stderr' ? `[stderr] ${text}` : text)
      return
    }
    if (type === 'result' || type === 'eval-result' || type === 'done') {
      clearTimeout(call.timer)
      this.pending.delete(matchedKey)
      call.resolve({
        ok: true,
        value: frame.value ?? frame.result ?? frame.formatted,
        output: call.output,
        durationMs: Math.round((performance.now() - call.started) * 10) / 10,
      })
      return
    }
    if (type === 'cancelled') {
      clearTimeout(call.timer)
      this.pending.delete(matchedKey)
      call.resolve({
        ok: false,
        output: call.output,
        error: 'Evaluation was cancelled.',
        durationMs: Math.round((performance.now() - call.started) * 10) / 10,
      })
      return
    }
    if (type === 'error' || type === 'protocol-error') {
      clearTimeout(call.timer)
      this.pending.delete(matchedKey)
      const errObj = frame.error && typeof frame.error === 'object' ? frame.error as { message?: string, name?: string } : null
      const errMsg = typeof frame.message === 'string'
        ? frame.message
        : errObj?.message
          ? (errObj.name && errObj.name !== 'Error' ? `${errObj.name}: ${errObj.message}` : errObj.message)
          : typeof frame.error === 'string'
            ? frame.error
            : 'Tinker evaluation failed.'
      call.resolve({
        ok: false,
        output: call.output,
        error: errMsg,
        durationMs: Math.round((performance.now() - call.started) * 10) / 10,
      })
    }
  }

  async evaluate(code: string, options: { readOnly?: boolean, sandbox?: boolean, timeoutMs?: number } = {}): Promise<TinkerEvalResult> {
    await this.ensureStarted()
    this.lastUsed = Date.now()
    const id = `t_${++this.counter}`
    const started = performance.now()
    const timeoutMs = options.timeoutMs ?? 20_000

    return new Promise<TinkerEvalResult>((resolveCall, rejectCall) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        try {
          this.proc?.stdin.write(`${JSON.stringify({ op: 'cancel', id })}\n`)
        }
        catch { /* ignore */ }
        rejectCall(new EngineFailure({ message: 'Model code timed out.', code: 'TINKER_TIMEOUT' }))
      }, timeoutMs)

      this.pending.set(id, { resolve: resolveCall, reject: rejectCall, output: [], started, timer })
      const payload = JSON.stringify({
        op: 'eval',
        id,
        code,
        readOnly: Boolean(options.readOnly),
        sandbox: Boolean(options.sandbox),
      })
      this.proc!.stdin.write(`${payload}\n`)
    })
  }

  close(): void {
    for (const [, call] of this.pending)
      clearTimeout(call.timer)
    this.pending.clear()
    try {
      this.proc?.kill('SIGKILL')
    }
    catch { /* ignore */ }
    this.proc = null
    this.readyPromise = null
  }
}

export class TinkerPool {
  private workers = new Map<string, TinkerWorker>()

  private workerFor(projectPath: string): TinkerWorker {
    const abs = resolve(projectPath)
    let worker = this.workers.get(abs)
    if (!worker) {
      worker = new TinkerWorker(abs)
      this.workers.set(abs, worker)
    }
    return worker
  }

  async evaluate(projectPath: string, code: string, options: { readOnly?: boolean, sandbox?: boolean } = {}): Promise<TinkerEvalResult> {
    return this.workerFor(projectPath).evaluate(code, options)
  }

  /**
   * Edit a row through the Stacks model so validation rules, state transitions,
   * hooks, encryption and audit logging run. Refuses on read-only connections.
   */
  async updateThroughModel(args: {
    projectPath: string
    modelName: string
    primaryKey: string
    id: string | number
    changes: Record<string, unknown>
    readOnly: boolean
  }): Promise<TinkerEvalResult> {
    if (args.readOnly)
      throw new EngineFailure({ message: 'This connection is read-only, so model updates are disabled.', code: 'READ_ONLY' })
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(args.modelName))
      throw new EngineFailure({ message: 'Invalid model name.', code: 'INVALID_MODEL' })

    const code = `
      const __record = ${args.modelName}.where(${JSON.stringify(args.primaryKey)}, ${JSON.stringify(args.id)}).first()
      if (!__record) throw new Error(${JSON.stringify(`${args.modelName} #${args.id} no longer exists.`)})
      __record.update(${JSON.stringify(args.changes)})
      ${args.modelName}.where(${JSON.stringify(args.primaryKey)}, ${JSON.stringify(args.id)}).first()?.toJSON()
    `.trim()
    return this.evaluate(args.projectPath, code, { readOnly: false })
  }

  close(projectPath: string): void {
    const abs = resolve(projectPath)
    this.workers.get(abs)?.close()
    this.workers.delete(abs)
  }

  closeAll(): void {
    for (const worker of this.workers.values())
      worker.close()
    this.workers.clear()
  }

  reapIdle(maxIdleMs = 10 * 60_000): void {
    for (const [path, worker] of this.workers) {
      if (worker.idleMs > maxIdleMs) {
        worker.close()
        this.workers.delete(path)
      }
    }
  }
}
