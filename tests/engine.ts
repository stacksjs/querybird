import type { EngineReply } from '../app/QueryBird/engines/protocol'
import type { StartEngine } from '../app/QueryBird/engines/pool'
import type { Cell, RunEvent } from '../app/QueryBird/engines/types'
import { join } from 'node:path'
import process from 'node:process'
import { EnginePool } from '../app/QueryBird/engines/pool'

const worker = JSON.stringify(join(import.meta.dir, '../app/QueryBird/engines/worker.ts'))

/** Starts the engine process from source, as the packaged app starts it from itself. */
export const startEngine: StartEngine = (onReply, onExit) => {
  const child = Bun.spawn([process.execPath, '-e', `(await import(${worker})).default()`], {
    // Away from the project, so its bunfig preloads nothing: the packaged process has none either.
    cwd: '/',
    stdio: ['ignore', 'inherit', 'inherit'],
    ipc: message => onReply(message as EngineReply),
    onExit,
  })
  return { send: message => child.send(message), kill: () => child.kill('SIGKILL') }
}

export function testPool(): EnginePool {
  return new EnginePool(startEngine)
}

export interface Collected { columns: string[], rows: Cell[][], events: RunEvent[], error?: Extract<RunEvent, { t: 'error' }> }

/** Runs a script and gathers what the window would receive. */
export async function collect(pool: EnginePool, id: string, sql: string, lane = 'tab', limit: number | null = null): Promise<Collected> {
  const events: RunEvent[] = []
  await pool.run(id, { lane, sql, limit }, event => events.push(event))
  return {
    events,
    columns: events.flatMap(event => event.t === 'columns' ? event.columns.map(column => column.name) : []),
    rows: events.flatMap(event => event.t === 'rows' ? event.rows : []),
    error: events.find(event => event.t === 'error'),
  }
}
