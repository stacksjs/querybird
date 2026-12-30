import type { EngineRequest, EngineRequests } from './protocol'
import type { Cell, ConnectionTarget, EngineConnection, RunEvent, Session, Value } from './types'
import { Buffer } from 'node:buffer'
import { readCatalog, scanStatements } from 'bun-query-builder/inspect'
import { changeScript, sqlLiteral } from '../sql/changes'
import { reviewStatements } from '../sql/policy'
import { quoteName, quoteTable } from '../sql/select'
import { cellOf, keptValue } from './cells'
import { detailOf, EngineFailure } from './errors'
import { exportTo } from './export'
import { openEngine } from './open'
import { BROWSE } from './protocol'

/** Rows sent at a time: enough to fill the window at once, few enough to keep it moving. */
const BATCH = 300

function emitRowBatches(rows: import('./types').Value[][], emit: (event: RunEvent) => void): void {
  const total = rows.length
  for (let from = 0; from < total; from += BATCH) {
    const end = Math.min(from + BATCH, total)
    const batch = new Array<import('./types').Cell[]>(end - from)
    for (let r = from; r < end; r++) {
      const src = rows[r]!
      const cols = src.length
      const out = new Array<import('./types').Cell>(cols)
      for (let c = 0; c < cols; c++)
        out[c] = cellOf(src[c]!)
      batch[r - from] = out
    }
    emit({ t: 'rows', rows: batch })
  }
}

function encodeBatch(rows: readonly (readonly Value[])[], from: number, end: number): Cell[][] {
  const count = end - from
  const batch = new Array<Cell[]>(count)
  for (let i = 0; i < count; i++) {
    const src = rows[from + i]!
    const out = new Array<Cell>(src.length)
    for (let j = 0; j < src.length; j++)
      out[j] = cellOf(src[j]!)
    batch[i] = out
  }
  return batch
}

interface Lane { session: Session, transaction: boolean }

/** One open database, without the process around it, so tests can use it directly. */
export function createWorker() {
  let connection: EngineConnection | undefined
  let target: ConnectionTarget | undefined
  const lanes = new Map<string, Promise<Lane>>()
  const laneLocks = new Map<string, Promise<unknown>>()

  /** Serializes mutating/transactional calls on the same lane so BEGIN/COMMIT never interleave. */
  function withLaneLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const prev = laneLocks.get(name) ?? Promise.resolve()
    const next = prev.then(fn)
    const tracked = next.then(() => {}, () => {}).finally(() => {
      if (laneLocks.get(name) === tracked)
        laneLocks.delete(name)
    })
    laneLocks.set(name, tracked)
    return next
  }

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
    return withLaneLock(name, async () => {
      const conn = opened()
      const { dialect, nonSql } = conn
      const current = await lane(name)

      // Non-SQL engines (Redis CLI, DynamoDB PartiQL) enforce their own command grammar and read-only rules.
      if (nonSql) {
        const trimmed = sql.trim()
        emit({ t: 'statement', index: 0, start: 0, end: trimmed.length, sql: trimmed })
        const started = performance.now()
        const ms = (): number => Math.round((performance.now() - started) * 10) / 10
        try {
          const { columns, rows, affected } = await current.session.query(trimmed)
          const more = limit !== null && rows.length > limit
          if (more)
            rows.length = limit
          if (columns.length)
            emit({ t: 'columns', columns })
          emitRowBatches(rows, emit)
          emit({ t: 'done', rows: rows.length, affected, ms: ms(), more })
        }
        catch (error) {
          emit({ t: 'error', ...detailOf(error), ms: ms() })
        }
        emit({ t: 'end', transaction: false })
        return null
      }

      // Scan once and reuse the parsed statements for both read-only policy and execution.
      const statements = scanStatements(sql, dialect)
      const review = target!.readonly ? reviewStatements(statements, 'readonly') : undefined
      if (review?.verdict === 'refuse')
        throw new EngineFailure({ message: review.reason!, code: 'READ_ONLY' })

      for (const [index, statement] of statements.entries()) {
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
          emitRowBatches(rows, emit)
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
    })
  }

  return {
    async open({ target: wanted }: EngineRequests['open']['args']): Promise<EngineRequests['open']['result']> {
      connection = await openEngine(wanted)
      target = wanted
      return {
        dialect: connection.dialect,
        ...(connection.nonSql ? { nonSql: connection.nonSql } : {}),
        version: connection.version,
        encrypted: connection.encrypted,
      }
    },
    async catalog({ schemas }: EngineRequests['catalog']['args']): Promise<EngineRequests['catalog']['result']> {
      const conn = opened()
      if (conn.customCatalog)
        return conn.customCatalog()
      const { session } = await lane(BROWSE)
      return readCatalog(session.objects, conn.dialect, schemas ? { schemas } : {})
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
    async applyChanges({ lane: name, operations }: EngineRequests['applyChanges']['args']): Promise<EngineRequests['applyChanges']['result']> {
      return withLaneLock(name, async () => {
        const { dialect } = opened()
        if (target!.readonly)
          throw new EngineFailure({ message: 'This connection is read-only, so changes cannot be applied.', code: 'READ_ONLY' })
        if (!operations.length)
          return { applied: 0, sql: '', ms: 0 }
        const plan = changeScript(operations, dialect)
        const { session } = await lane(name)
        const started = performance.now()
        await session.query('BEGIN')
        try {
          for (let index = 0; index < plan.statements.length; index++) {
            const op = operations[index]!
            let res
            try {
              res = await session.query(plan.statements[index]!)
            }
            catch (error) {
              const detail = detailOf(error)
              throw new EngineFailure({ ...detail, operationIndex: index })
            }
            if ((op.kind === 'update' || op.kind === 'delete') && res.affected !== 1) {
              throw new EngineFailure({
                message: res.affected === 0
                  ? `Row ${index + 1} in ${op.table.name} was changed or deleted by someone else. Refresh to see the current row; no changes were applied.`
                  : `Statement ${index + 1} in ${op.table.name} matched ${res.affected} rows instead of 1. Rolled back so nothing unexpected changed.`,
                code: 'CONFLICT',
                operationIndex: index,
              })
            }
          }
          await session.query('COMMIT')
          return { applied: plan.statements.length, sql: plan.sql, ms: Math.round((performance.now() - started) * 10) / 10 }
        }
        catch (error) {
          await session.query('ROLLBACK').catch(() => {})
          throw error
        }
      })
    },
    async explain({ lane: name, sql }: EngineRequests['explain']['args']): Promise<EngineRequests['explain']['result']> {
      const { dialect, nonSql } = opened()
      if (nonSql)
        throw new EngineFailure({ message: `Query plan EXPLAIN is not supported on ${nonSql === 'redis' ? 'Redis' : 'DynamoDB'} connections.`, code: 'EXPLAIN_UNSUPPORTED' })
      const statements = scanStatements(sql, dialect)
      if (statements.length !== 1)
        throw new EngineFailure({ message: 'Select a single statement to explain.', code: 'SINGLE_STATEMENT' })
      const statement = statements[0]!
      const { session } = await lane(name)
      const started = performance.now()
      const ms = (): number => Math.round((performance.now() - started) * 10) / 10
      if (dialect === 'sqlite') {
        const res = await session.query(`EXPLAIN QUERY PLAN\n${statement.sql}`)
        return { format: 'table', columns: res.columns, rows: res.rows.map(row => row.map(cellOf)), raw: res.rows, ms: ms() }
      }
      const query = dialect === 'postgres' ? `EXPLAIN (FORMAT JSON)\n${statement.sql}` : `EXPLAIN FORMAT=JSON\n${statement.sql}`
      const res = await session.query(query)
      const first = res.rows[0]?.[0]
      const text = typeof first === 'string' ? first : ''
      let raw: unknown = text
      try {
        raw = JSON.parse(text)
      }
      catch { /* keep text */ }
      return { format: 'json', raw, ms: ms() }
    },
    async importRows({ lane: name, table, columns, rows }: EngineRequests['importRows']['args']): Promise<EngineRequests['importRows']['result']> {
      return withLaneLock(name, async () => {
        const { dialect } = opened()
        if (target!.readonly)
          throw new EngineFailure({ message: 'This connection is read-only, so rows cannot be imported.', code: 'READ_ONLY' })
        if (!rows.length || !columns.length)
          return { inserted: 0, ms: 0 }
        const { session } = await lane(name)
        const targetTable = quoteTable(table, dialect)
        const colNames = columns.map(col => quoteName(col.name, dialect)).join(', ')
        const started = performance.now()
        const chunk = 200
        await session.query('BEGIN')
        try {
          for (let from = 0; from < rows.length; from += chunk) {
            const slice = rows.slice(from, from + chunk)
            const tuples = slice.map(row => `(${columns.map(col => sqlLiteral(row[col.name] ?? null, col.kind, dialect)).join(', ')})`).join(',\n')
            await session.query(`INSERT INTO ${targetTable} (${colNames}) VALUES\n${tuples}`)
          }
          await session.query('COMMIT')
          return { inserted: rows.length, ms: Math.round((performance.now() - started) * 10) / 10 }
        }
        catch (error) {
          await session.query('ROLLBACK').catch(() => {})
          throw error
        }
      })
    },
    async processes(): Promise<EngineRequests['processes']['result']> {
      const { dialect, nonSql } = opened()
      if (nonSql || dialect === 'sqlite')
        return { supported: false, processes: [] }
      const { session } = await lane(BROWSE)
      if (dialect === 'postgres') {
        const rows = await session.objects(
          `SELECT pid::text AS id, COALESCE(usename, '') AS "user", COALESCE(datname, '') AS database, COALESCE(state, '') AS state, COALESCE(query, '') AS query, COALESCE(client_addr::text, 'local') AS host, COALESCE(EXTRACT(EPOCH FROM (now() - query_start))::int::text || ' s', '') AS time FROM pg_stat_activity WHERE pid <> pg_backend_pid() ORDER BY query_start DESC NULLS LAST`,
          [],
        ) as Record<string, unknown>[]
        return { supported: true, processes: rows.map(r => ({ id: String(r.id ?? ''), user: String(r.user ?? ''), database: String(r.database ?? ''), state: String(r.state ?? ''), query: String(r.query ?? ''), host: String(r.host ?? ''), time: String(r.time ?? '') })) }
      }
      const rows = await session.objects('SHOW FULL PROCESSLIST', []) as Record<string, unknown>[]
      return {
        supported: true,
        processes: rows.map(r => ({
          id: String(r.Id ?? r.id ?? ''),
          user: String(r.User ?? r.user ?? ''),
          database: String(r.db ?? r.Db ?? ''),
          state: String(r.State ?? r.Command ?? ''),
          query: String(r.Info ?? ''),
          host: String(r.Host ?? ''),
          time: r.Time !== undefined && r.Time !== null ? `${r.Time} s` : '',
        })),
      }
    },
    async killProcess({ pid }: EngineRequests['killProcess']['args']): Promise<EngineRequests['killProcess']['result']> {
      const { dialect, nonSql } = opened()
      if (target!.readonly)
        throw new EngineFailure({ message: 'This connection is read-only, so server queries cannot be stopped from here.', code: 'READ_ONLY' })
      if (!/^\d+$/.test(pid))
        throw new EngineFailure({ message: 'Process ID must be a number.', code: 'INVALID_PID' })
      if (nonSql || dialect === 'sqlite')
        return { killed: false }
      const { session } = await lane(BROWSE)
      if (dialect === 'postgres') {
        const res = await session.query(`SELECT pg_cancel_backend(${pid})`)
        return { killed: res.rows[0]?.[0] === 'true' }
      }
      await session.query(`KILL QUERY ${pid}`)
      return { killed: true }
    },
    async users(): Promise<EngineRequests['users']['result']> {
      const { dialect, nonSql } = opened()
      if (nonSql || dialect === 'sqlite')
        return { supported: false, users: [] }
      const { session } = await lane(BROWSE)
      if (dialect === 'postgres') {
        const rows = await session.objects(
          `SELECT rolname AS name, rolsuper AS superuser, rolcanlogin AS can_login, rolcreatedb AS create_db, rolcreaterole AS create_role FROM pg_roles ORDER BY rolname`,
          [],
        ) as Record<string, unknown>[]
        return {
          supported: true,
          users: rows.map(r => ({
            name: String(r.name ?? ''),
            superuser: r.superuser === true || r.superuser === 't' || r.superuser === 'true',
            canLogin: r.can_login === true || r.can_login === 't' || r.can_login === 'true',
            detail: [
              (r.superuser === true || r.superuser === 't' || r.superuser === 'true') ? 'superuser' : '',
              (r.create_db === true || r.create_db === 't' || r.create_db === 'true') ? 'createdb' : '',
              (r.create_role === true || r.create_role === 't' || r.create_role === 'true') ? 'createrole' : '',
            ].filter(Boolean).join(', '),
          })),
        }
      }
      try {
        const rows = await session.objects(`SELECT User AS name, Host AS host, account_locked AS locked FROM mysql.user ORDER BY User, Host`, []) as Record<string, unknown>[]
        return {
          supported: true,
          users: rows.map(r => ({
            name: String(r.name ?? ''),
            host: String(r.host ?? ''),
            locked: String(r.locked ?? '').toUpperCase() === 'Y',
          })),
        }
      }
      catch {
        const rows = await session.objects(`SELECT CURRENT_USER() AS name`, []) as Record<string, unknown>[]
        return {
          supported: true,
          users: rows.map(r => ({ name: String(r.name ?? ''), detail: 'Limited privileges (showing current user)' })),
        }
      }
    },
    async redisScan({ pattern, cursor, count }: EngineRequests['redisScan']['args']): Promise<EngineRequests['redisScan']['result']> {
      const api = opened().redis
      if (!api)
        throw new EngineFailure({ message: 'This connection is not a Redis server.', code: 'NOT_REDIS' })
      return api.scan(pattern ?? '*', cursor ?? '0', count ?? 100)
    },
    async redisGet({ key }: EngineRequests['redisGet']['args']): Promise<EngineRequests['redisGet']['result']> {
      const api = opened().redis
      if (!api)
        throw new EngineFailure({ message: 'This connection is not a Redis server.', code: 'NOT_REDIS' })
      return api.getKey(key)
    },
    async redisSet(args: EngineRequests['redisSet']['args']): Promise<EngineRequests['redisSet']['result']> {
      const api = opened().redis
      if (!api)
        throw new EngineFailure({ message: 'This connection is not a Redis server.', code: 'NOT_REDIS' })
      return api.setKey(args)
    },
    async redisDel({ key }: EngineRequests['redisDel']['args']): Promise<EngineRequests['redisDel']['result']> {
      const api = opened().redis
      if (!api)
        throw new EngineFailure({ message: 'This connection is not a Redis server.', code: 'NOT_REDIS' })
      return api.deleteKey(key)
    },
    async dynamoQuery(args: EngineRequests['dynamoQuery']['args']): Promise<EngineRequests['dynamoQuery']['result']> {
      const api = opened().dynamo
      if (!api)
        throw new EngineFailure({ message: 'This connection is not a DynamoDB connection.', code: 'NOT_DYNAMODB' })
      return api.queryItems(args)
    },
    async dynamoPut({ table, item }: EngineRequests['dynamoPut']['args']): Promise<EngineRequests['dynamoPut']['result']> {
      const api = opened().dynamo
      if (!api)
        throw new EngineFailure({ message: 'This connection is not a DynamoDB connection.', code: 'NOT_DYNAMODB' })
      return api.putItem(table, item)
    },
    async dynamoDelete({ table, key }: EngineRequests['dynamoDelete']['args']): Promise<EngineRequests['dynamoDelete']['result']> {
      const api = opened().dynamo
      if (!api)
        throw new EngineFailure({ message: 'This connection is not a DynamoDB connection.', code: 'NOT_DYNAMODB' })
      return api.deleteItem(table, key)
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
