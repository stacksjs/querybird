import type { EngineOperation, EngineReply, EngineRequests } from './protocol'
import type { ConnectionTarget, RunEvent } from './types'
import { EngineFailure } from './errors'
import { BROWSE } from './protocol'

/** The far end of an engine process. */
export interface EngineChild { send: (message: object) => void, kill: () => void }
export type StartEngine = (onReply: (reply: EngineReply) => void, onExit: () => void) => EngineChild

interface Pending { resolve: (value: never) => void, reject: (error: Error) => void, onEvent?: (event: RunEvent) => void }

/** Requests to one engine process, matched with their replies. */
class EngineProcess {
  private readonly pending = new Map<number, Pending>()
  private readonly child: EngineChild
  private nextId = 0
  private ending: EngineFailure | undefined
  ended = false

  constructor(start: StartEngine) {
    this.child = start(reply => this.receive(reply), () => this.finish())
  }

  request<O extends EngineOperation>(op: O, args: EngineRequests[O]['args'], onEvent?: (event: RunEvent) => void): Promise<EngineRequests[O]['result']> {
    if (this.ended)
      return Promise.reject(this.reason())
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onEvent })
      this.child.send({ id, op, args })
    })
  }

  end(reason?: EngineFailure): void {
    this.ending = reason
    this.child.kill()
    this.finish()
  }

  private receive(reply: EngineReply): void {
    const waiting = this.pending.get(reply.id)
    if (!waiting)
      return
    if ('event' in reply)
      return waiting.onEvent?.(reply.event)
    this.pending.delete(reply.id)
    if ('error' in reply)
      waiting.reject(new EngineFailure(reply.error))
    else
      waiting.resolve(reply.result as never)
  }

  private reason(): EngineFailure {
    return this.ending ?? new EngineFailure({ message: 'The database process ended unexpectedly. It may have run out of memory.', code: 'PROCESS_ENDED' })
  }

  private finish(): void {
    this.ended = true
    const waiting = [...this.pending.values()]
    this.pending.clear()
    for (const { reject } of waiting)
      reject(this.reason())
  }
}

export type OpenedConnection = EngineRequests['open']['result']
interface OpenConnection {
  target: ConnectionTarget
  about: OpenedConnection
  processes: Map<string, Promise<EngineProcess>>
  /** SQLite only: started ahead, so the first query of a new tab does not wait for a process. */
  spare?: Promise<EngineProcess>
}

/**
 * Every database that is open, by connection id. A server connection has one
 * process for all its conversations; SQLite has one for each, because a query
 * there blocks its process and can only be stopped with it.
 */
export class EnginePool {
  private readonly connections = new Map<string, OpenConnection>()
  private readonly laneReapers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly start: StartEngine, private readonly options: { prewarmSpare?: boolean } = {}) {}

  async open(id: string, target: ConnectionTarget): Promise<OpenedConnection> {
    this.close(id)
    const { process, about } = await this.launch(target)
    const connection: OpenConnection = { target, about, processes: new Map([[keyOf(target, BROWSE), Promise.resolve(process)]]) }
    this.connections.set(id, connection)
    if (this.options.prewarmSpare)
      this.warmSpare(id, connection)
    return about
  }

  /** Opens and closes again, to check what someone typed. */
  async test(target: ConnectionTarget): Promise<OpenedConnection> {
    const { process, about } = await this.launch(target)
    process.end()
    return about
  }

  about(id: string): OpenedConnection | undefined {
    return this.connections.get(id)?.about
  }

  async request<O extends Exclude<EngineOperation, 'open' | 'run'>>(id: string, lane: string, op: O, args: EngineRequests[O]['args']): Promise<EngineRequests[O]['result']> {
    return (await this.process(id, lane)).request(op, args)
  }

  async run(id: string, args: EngineRequests['run']['args'], onEvent: (event: RunEvent) => void): Promise<void> {
    await (await this.process(id, args.lane)).request('run', args, onEvent)
  }

  /** Stops what a conversation is running. On a server its connection stays; on SQLite the next query starts a new process. */
  async cancel(id: string, lane: string): Promise<void> {
    const connection = this.connections.get(id)
    const key = connection && keyOf(connection.target, lane)
    const process = key !== undefined ? await connection!.processes.get(key) : undefined
    if (!process)
      return
    if (connection!.target.engine === 'sqlite') {
      connection!.processes.delete(key!)
      process.end(new EngineFailure({ message: 'Stopped.', code: 'CANCELLED', cancelled: true }))
    }
    else {
      await process.request('cancel', { lane })
    }
  }

  async closeLane(id: string, lane: string): Promise<void> {
    this.cancelLaneReap(id, lane)
    const connection = this.connections.get(id)
    const key = connection && keyOf(connection.target, lane)
    const process = key !== undefined ? await connection!.processes.get(key) : undefined
    if (!process || process.ended)
      return
    if (connection!.target.engine === 'sqlite') {
      connection!.processes.delete(key!)
      process.end()
    }
    else {
      await process.request('closeLane', { lane })
    }
  }

  /** Keeps an ephemeral lane warm briefly for back-to-back ops, then closes it when idle. */
  releaseEphemeralLane(id: string, lane: string, idleMs = 30_000): void {
    const reaperKey = `${id}\0${lane}`
    const prev = this.laneReapers.get(reaperKey)
    if (prev)
      clearTimeout(prev)
    const timer = setTimeout(() => {
      this.laneReapers.delete(reaperKey)
      void this.closeLane(id, lane).catch(() => {})
    }, idleMs)
    timer.unref?.()
    this.laneReapers.set(reaperKey, timer)
  }

  private cancelLaneReap(id: string, lane: string): void {
    const reaperKey = `${id}\0${lane}`
    const prev = this.laneReapers.get(reaperKey)
    if (prev) {
      clearTimeout(prev)
      this.laneReapers.delete(reaperKey)
    }
  }

  close(id: string): void {
    void this.closeAndWait(id)
  }

  /** Closes every worker handle for a connection and waits for in-flight launches to stop. */
  async closeAndWait(id: string): Promise<void> {
    const prefix = `${id}\0`
    for (const [key, timer] of this.laneReapers) {
      if (key.startsWith(prefix)) {
        clearTimeout(timer)
        this.laneReapers.delete(key)
      }
    }
    const connection = this.connections.get(id)
    this.connections.delete(id)
    const pending = [...connection?.processes.values() ?? [], ...connection?.spare ? [connection.spare] : []]
    await Promise.allSettled(
      pending.map(process => process.then(running => running.end(new EngineFailure({ message: 'This connection was closed.', code: 'CLOSED' })), () => {})),
    )
  }

  closeAll(): void {
    for (const id of [...this.connections.keys()])
      this.close(id)
  }

  private async process(id: string, lane: string): Promise<EngineProcess> {
    this.cancelLaneReap(id, lane)
    const connection = this.connections.get(id)
    if (!connection)
      throw new EngineFailure({ message: 'This connection is not open.', code: 'NOT_OPEN' })
    const key = keyOf(connection.target, lane)
    for (;; ) {
      const current = connection.processes.get(key)
      if (!current)
        break
      const process = await current.catch(() => undefined)
      if (process && !process.ended)
        return process
      // Gone or never started. Whoever sees that first clears it; the others go round and share the new one.
      if (connection.processes.get(key) === current)
        connection.processes.delete(key)
    }
    const launched = this.next(id, connection)
    connection.processes.set(key, launched)
    return launched
  }

  /** Keeps one spare SQLite worker warm in the background so the first query tab or post-cancel run starts immediately. */
  private warmSpare(id: string, connection: OpenConnection): void {
    if (connection.target.engine !== 'sqlite' || connection.target.file === ':memory:' || connection.spare || this.connections.get(id) !== connection)
      return
    const warming = this.launch(connection.target).then(({ process }) => {
      if (this.connections.get(id) !== connection) {
        process.end()
        throw new EngineFailure({ message: 'This connection was closed.', code: 'CLOSED' })
      }
      return process
    })
    // Prevent unhandled rejection if the connection closes before the spare finishes starting.
    warming.catch(() => {})
    connection.spare = warming
  }

  /** The spare process if it is still good, or else a new one. */
  private async next(id: string, connection: OpenConnection): Promise<EngineProcess> {
    const spare = connection.spare
    connection.spare = undefined
    const ready = await spare?.catch(() => undefined)
    const chosen = ready && !ready.ended ? ready : (await this.launch(connection.target)).process
    if (this.options.prewarmSpare)
      this.warmSpare(id, connection)
    return chosen
  }

  private async launch(target: ConnectionTarget): Promise<{ process: EngineProcess, about: OpenedConnection }> {
    const process = new EngineProcess(this.start)
    try {
      return { process, about: await process.request('open', { target }) }
    }
    catch (error) {
      process.end()
      throw error
    }
  }
}

function keyOf(target: ConnectionTarget, lane: string): string {
  return target.engine === 'sqlite' ? lane : 'server'
}
