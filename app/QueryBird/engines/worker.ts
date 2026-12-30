import type { EngineRequest, EngineRequests } from './protocol'
import type { ConnectionTarget, EngineConnection, RunEvent, Session } from './types'
import { Buffer } from 'node:buffer'
import { readCatalog, scanStatements } from 'bun-query-builder/inspect'
import { reviewScript } from '../sql/policy'
import { cellOf, keptValue } from './cells'
import { detailOf, EngineFailure } from './errors'
import { exportTo } from './export'
import { openEngine } from './open'
import { BROWSE } from './protocol'

/** Rows sent at a time: enough to fill the window at once, few enough to keep it moving. */
const BATCH = 300

interface Lane { session: Session, transaction: boolean }

/** One open database, without the process around it, so tests can use it directly. */
export function createWorker() {
  let connection: EngineConnection | undefined
  let target: ConnectionTarget | undefined
  const lanes = new Map<string, Promise<Lane>>()

  function opened(): EngineConnection {
    if (!connection)
      throw new EngineFailure({ message: 'This connection is closed.', code: 'CLOSED' })
    return connection
  }

  function lane(name: string): Promise<Lane> {
    let found = lanes.get(name)
    if (!found) {
      found = opened().session().then(session => ({ session, transaction: false }))
      lanes.set(name, found)
      // A session that could not be opened is tried again next time.
      found.catch(() => lanes.delete(name))
    }
    return found
  }

  async function run({ lane: name, sql, limit }: EngineRequests['run']['args'], emit: (event: RunEvent) => void): Promise<null> {
    const { dialect } = opened()
    const current = await lane(name)
    // The agent has already asked and been told. This is the last look before the database.
    const review = target!.readonly ? reviewScript(sql, dialect, 'readonly') : undefined
    if (review?.verdict === 'refuse')
      throw new EngineFailure({ message: review.reason!, code: 'READ_ONLY' })

    for (const [index, statement] of scanStatements(sql, dialect).entries()) {
      emit({ t: 'statement', index, start: statement.start, end: statement.end, sql: statement.sql })
      const started = performance.now()
      const ms = (): number => Math.round((performance.now() - started) * 10) / 10
      try {
        // One more than wanted, to know whether there are more without counting them.
        const bounded = limit !== null && statement.limitable
        const { columns, rows, affected } = await current.session.query(bounded ? `${statement.sql}\nLIMIT ${limit + 1}` : statement.sql)
        const more = bounded && rows.length > limit
        if (more)
          rows.length = limit
        if (columns.length)
          emit({ t: 'columns', columns })
        for (let from = 0; from < rows.length; from += BATCH)
          emit({ t: 'rows', rows: rows.slice(from, from + BATCH).map(row => row.map(cellOf)) })
        if (statement.kind === 'transaction')
          current.transaction = opensTransaction(statement.sql, current.transaction)
        emit({ t: 'done', rows: rows.length, affected, ms: ms(), more })
      }
      catch (error) {
        emit({ t: 'error', ...detailOf(error), ms: ms() })
        break
      }
    }
    emit({ t: 'end', transaction: current.transaction })
    return null
  }

  return {
    async open({ target: wanted }: EngineRequests['open']['args']): Promise<EngineRequests['open']['result']> {
      connection = await openEngine(wanted)
      target = wanted
      return { dialect: connection.dialect, version: connection.version, encrypted: connection.encrypted }
    },
    async catalog({ schemas }: EngineRequests['catalog']['args']): Promise<EngineRequests['catalog']['result']> {
      const { session } = await lane(BROWSE)
      return readCatalog(session.objects, opened().dialect, schemas ? { schemas } : {})
    },
    run,
    async export({ lane: name, sql, ordered, ...options }: EngineRequests['export']['args']): Promise<EngineRequests['export']['result']> {
      const { dialect } = opened()
      const statements = scanStatements(sql, dialect)
      if (statements.length !== 1 || statements[0]!.kind !== 'read')
        throw new EngineFailure({ message: 'Only a single query that reads can be exported.', code: 'NOT_A_READ' })
      const { session } = await lane(name)
      const [{ sql: text, limitable }] = statements as [typeof statements[0] & object]
      return exportTo(limitable ? session.parts(text, 1000, ordered) : [await session.query(text)], dialect, options)
    },
    async cancel({ lane: name }: EngineRequests['cancel']['args']): Promise<null> {
      await (await lanes.get(name))?.session.cancel()
      return null
    },
    async closeLane({ lane: name }: EngineRequests['closeLane']['args']): Promise<null> {
      const closing = lanes.get(name)
      lanes.delete(name)
      await (await closing)?.session.close()
      return null
    },
    async value({ ref }: EngineRequests['value']['args']): Promise<EngineRequests['value']['result']> {
      const value = keptValue(ref)
      return value === undefined ? null : typeof value === 'string' ? { text: value } : { base64: Buffer.from(value).toString('base64') }
    },
    close: async () => connection?.close(),
  }
}

function opensTransaction(sql: string, before: boolean): boolean {
  if (/^\s*(?:begin|start)\b/i.test(sql))
    return true
  // `ROLLBACK TO` goes back to a savepoint and stays inside.
  return /^\s*(?:commit|end|rollback(?!\s+(?:work\s+|transaction\s+)?to\b))\b/i.test(sql) ? false : before
}

/** The process itself: requests in, replies out, and gone when the app is. */
export default function engineProcess(): void {
  const worker = createWorker()
  const reply = (message: object): void => { process.send!(message) }
  process.on('message', async ({ id, op, args }: EngineRequest) => {
    try {
      const result = op === 'run'
        ? await worker.run(args as EngineRequests['run']['args'], event => reply({ id, event }))
        : await (worker[op] as (args: unknown) => Promise<unknown>)(args)
      reply({ id, result })
    }
    catch (error) {
      reply({ id, error: detailOf(error) })
    }
  })
  process.on('disconnect', () => process.exit())
}
