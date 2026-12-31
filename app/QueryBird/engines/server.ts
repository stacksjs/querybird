import type { CellKind, ConnectionTarget, EngineConnection, ResultColumn, ResultSet, Session, Value } from './types'
import { Buffer } from 'node:buffer'
import { SQL } from 'bun'
import { EngineFailure, offsetOfCharacter } from './errors'

/** MySQL and PostgreSQL through Bun's own client, one connection per session. */
export async function openServer(target: ConnectionTarget): Promise<EngineConnection> {
  const postgres = target.engine === 'postgres'
  const { encrypted, client: initialClient } = await chooseTls(target)
  const sessions = new Set<Session>()
  const sharedPgTypes: { map: Map<number, ResultColumn> | null } = { map: null }
  let reusedClient: SQL | undefined = initialClient
  const open = async (): Promise<Session> => {
    const preconnected = reusedClient
    reusedClient = undefined
    const session = await openSession(target, encrypted, postgres, sharedPgTypes, preconnected)
    sessions.add(session)
    return { ...session, close: async () => { sessions.delete(session); await session.close() } }
  }

  // The first session answers for the server's version and is then kept for the catalog and the grid.
  const first = await open()
  const [about] = await first.objects(postgres ? `SELECT current_setting('server_version') AS version` : 'SELECT VERSION() AS version', []) as { version: string }[]
  let spare: Session | undefined = first
  const dialect = postgres
    ? 'postgres'
    : target.engine === 'singlestore'
      ? 'singlestore'
      : target.engine === 'vitess'
        ? 'vitess'
        : 'mysql'
  return {
    dialect,
    version: about!.version,
    encrypted,
    async session() {
      const ready = spare ?? await open()
      spare = undefined
      return ready
    },
    async close() {
      await Promise.allSettled([...sessions].map(session => session.close()))
    },
  }
}

export function defaultPortOf(engine: ConnectionTarget['engine']): number {
  if (engine === 'postgres')
    return 5432
  if (engine === 'vitess')
    return 15306
  if (engine === 'redis')
    return 6379
  if (engine === 'turso' || engine === 'dynamodb')
    return 443
  return 3306
}

function client(target: ConnectionTarget, encrypted: boolean): SQL {
  const postgres = target.engine === 'postgres'
  const tlsHost = target.remoteHost ?? target.host
  return new SQL({
    adapter: postgres ? 'postgres' : 'mysql',
    // Everything is named, so nothing is taken from DATABASE_URL or PGUSER in the environment.
    hostname: target.host || '127.0.0.1',
    port: target.port || defaultPortOf(target.engine),
    username: target.username || (postgres ? 'postgres' : 'root'),
    password: target.password ?? '',
    database: target.database || (postgres ? 'postgres' : ''),
    tls: encrypted ? { rejectUnauthorized: target.tls === 'verify', ...(target.tls === 'verify' ? { serverName: tlsHost } : {}) } : false,
    // Asking an unencrypted server for its key is only safe where nobody can sit in between.
    allowPublicKeyRetrieval: isThisComputer(tlsHost),
    max: 1,
    idleTimeout: 0,
    connectionTimeout: 10,
    // Named statements break behind a pooler such as PgBouncer.
    ...(postgres ? { prepare: false } : {}),
  } as ConstructorParameters<typeof SQL>[0])
}

export function isThisComputer(host: string | undefined): boolean {
  return !host || ['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase())
}

/** Whether to encrypt. `prefer` tries it and reuses the live client when TLS succeeds. */
async function chooseTls(target: ConnectionTarget): Promise<{ encrypted: boolean, client?: SQL }> {
  if (target.tls === 'off')
    return { encrypted: false }
  if (target.tls !== 'prefer')
    return { encrypted: true }
  const attempt = client(target, true)
  try {
    await attempt.unsafe('SELECT 1')
    return { encrypted: true, client: attempt }
  }
  catch (error) {
    await attempt.close({ timeout: 0 }).catch(() => {})
    // A wrong password is the answer, not a reason to send it again unprotected.
    if (!/tls|ssl/i.test(`${(error as { code?: string }).code} ${(error as Error).message}`))
      throw unreachable(error, target)
    return { encrypted: false }
  }
}

interface RawResult extends Array<(Uint8Array | null)[]> {
  count: number | null
  columns?: { name: string, type: number, flags?: number, length?: number }[]
}

async function openSession(
  target: ConnectionTarget,
  encrypted: boolean,
  postgres: boolean,
  sharedPgTypes: { map: Map<number, ResultColumn> | null },
  preconnected?: SQL,
): Promise<Session> {
  const sql = preconnected ?? client(target, encrypted)
  const rows = async (text: string): Promise<Record<string, unknown>[]> => {
    const result = await sql.unsafe(text).raw() as RawResult
    const cols = result.columns ?? []
    const colLen = cols.length
    const out = new Array<Record<string, unknown>>(result.length)
    for (let r = 0; r < result.length; r++) {
      const src = result[r]!
      const obj: Record<string, unknown> = {}
      for (let c = 0; c < colLen; c++) {
        const raw = src[c]
        obj[cols[c]!.name] = raw ? utf8(raw) : raw
      }
      out[r] = obj
    }
    return out
  }

  const loadTypes = async (): Promise<Map<number, ResultColumn>> => {
    const loaded = new Map((await rows('SELECT oid::text AS oid, pg_catalog.format_type(oid, NULL) AS name, typcategory::text AS category FROM pg_catalog.pg_type'))
      .map(row => [Number(row.oid), { name: '', type: String(row.name), kind: postgresKind(String(row.name), String(row.category)) }]))
    sharedPgTypes.map = loaded
    return loaded
  }
  let types = sharedPgTypes.map ?? new Map<number, ResultColumn>()
  let thread = ''
  const applyReadonly = async (): Promise<void> => {
    const roSql = postgres ? 'SET default_transaction_read_only = on' : 'SET SESSION TRANSACTION READ ONLY'
    if (target.engine === 'singlestore' || target.engine === 'vitess')
      await sql.unsafe(roSql).catch(() => {})
    else
      await sql.unsafe(roSql)
  }
  try {
    if (postgres) {
      if (!sharedPgTypes.map)
        types = await loadTypes()
    }
    else {
      thread = String((await rows('SELECT CONNECTION_ID() AS id'))[0]?.id ?? '')
      // Bun sets UTC. Times should read as they do in every other client of this server.
      // SingleStore and Vitess proxies may refuse SET time_zone = DEFAULT; ignore gently there.
      if (target.engine === 'singlestore' || target.engine === 'vitess')
        await sql.unsafe('SET time_zone = DEFAULT').catch(() => {})
      else
        await sql.unsafe('SET time_zone = DEFAULT')
    }
    if (target.readonly)
      await applyReadonly()
  }
  catch (error) {
    await sql.close({ timeout: 0 }).catch(() => {})
    throw unreachable(error, target)
  }

  let running: { cancel: () => unknown } | undefined
  let stopped = false
  // While a result is read in parts, a stop can also arrive between two of them.
  let reading = false

  async function query(text: string): Promise<ResultSet> {
    if (!reading)
      stopped = false
    try {
      const asked = sql.unsafe(text).raw()
      running = asked as unknown as { cancel: () => unknown }
      const answer = await asked as RawResult | RawResult[]
      // A procedure can answer with several results; the last one with rows is the one to show.
      const result = lastResult(answer)
      if (!result.columns?.length)
        return { columns: [], rows: [], affected: Number(result.count ?? 0) }
      if (postgres && result.columns.some(column => !types.has(column.type)))
        types = await loadTypes()
      const columns = result.columns.map((column): ResultColumn => postgres
        ? { ...(types.get(column.type) ?? { type: 'unknown', kind: 'text' }), name: column.name }
        : { name: column.name, ...mysqlType(column.type, column.flags ?? 0, column.length ?? 0) })
      const decode = columns.map(column => postgres ? postgresCell(column.kind) : mysqlCell(column))
      const rowCount = result.length
      const colCount = decode.length
      const decodedRows = new Array<Value[]>(rowCount)
      for (let r = 0; r < rowCount; r++) {
        const src = result[r]!
        const out = new Array<Value>(colCount)
        for (let c = 0; c < colCount; c++) {
          const raw = src[c]
          out[c] = raw === null || raw === undefined ? null : decode[c]!(raw)
        }
        decodedRows[r] = out
      }
      return { columns, rows: decodedRows, affected: null }
    }
    catch (error) {
      throw stopped ? stoppedFailure() : failure(error, text)
    }
    finally {
      running = undefined
    }
  }

  /** Runs something small between the parts of a long read, without losing track of a stop. */
  const plain = async (text: string): Promise<void> => { await sql.unsafe(text) }

  async function* parts(text: string, size: number, ordered: boolean): AsyncGenerator<ResultSet> {
    if (!postgres && !ordered) {
      // Without a cursor or an order there is no safe way to split it.
      yield await query(text)
      return
    }
    stopped = false
    reading = true
    const sharded = target.engine === 'singlestore' || target.engine === 'vitess'
    // One moment in time for the whole read where the engine supports repeatable-read snapshots.
    if (!sharded)
      await plain(postgres ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY')
    try {
      if (postgres)
        await plain(`DECLARE querybird_read NO SCROLL CURSOR FOR\n${text}`)
      for (let offset = 0; ; offset += size) {
        const part = await query(postgres ? `FETCH ${size} FROM querybird_read` : `${text}\nLIMIT ${size} OFFSET ${offset}`)
        if (part.rows.length || offset === 0)
          yield part
        if (part.rows.length < size)
          return
        if (stopped)
          throw stoppedFailure()
      }
    }
    catch (error) {
      throw failure(error, text)
    }
    finally {
      reading = false
      if (!sharded)
        await plain('ROLLBACK').catch(() => {})
    }
  }

  return {
    query,
    parts,
    async objects(text, params) {
      try {
        return [...await sql.unsafe(text, params as string[])]
      }
      catch (error) {
        throw failure(error, text)
      }
    },
    async cancel() {
      if (!running && !reading)
        return
      stopped = true
      if (!running)
        return
      if (postgres)
        return void running.cancel()
      // MySQL's client cannot stop a query on the server; a second connection can.
      const threadId = Math.trunc(Number(thread))
      if (!Number.isFinite(threadId) || threadId <= 0)
        return
      const second = client(target, encrypted)
      try {
        await second.unsafe('KILL QUERY ' + String(threadId))
      }
      finally {
        await second.close({ timeout: 0 }).catch(() => {})
      }
    },
    close: async () => { await sql.close({ timeout: 0 }).catch(() => {}) },
  }
}

const stoppedFailure = (): EngineFailure => new EngineFailure({ message: 'Stopped.', code: 'CANCELLED', cancelled: true })

function lastResult(answer: RawResult | RawResult[]): RawResult {
  if ((answer as RawResult).columns !== undefined)
    return answer as RawResult
  const results = (answer as RawResult[]).filter(result => result?.columns !== undefined)
  return results.findLast(result => result.columns!.length > 0) ?? results.at(-1) ?? Object.assign([], { count: 0, columns: [] })
}

function postgresKind(name: string, category: string): CellKind {
  if (name === 'bytea')
    return 'binary'
  if (name === 'json' || name === 'jsonb')
    return 'json'
  return ({ N: 'number', B: 'boolean', D: 'date' } as Record<string, CellKind>)[category] ?? 'text'
}

const utf8Decoder = new TextDecoder('utf-8')
const utf8 = (value: Uint8Array): string => utf8Decoder.decode(value)
const pgBool = (value: Uint8Array): Value => value[0] === 0x74 ? 'true' : 'false'
const pgBinary = (value: Uint8Array): Value => Buffer.from(utf8(value.subarray(2)), 'hex')
const identityBytes = (value: Uint8Array): Value => value
const mysqlBit = (value: Uint8Array): Value => {
  let total = 0n
  for (let i = 0; i < value.length; i++)
    total = total * 256n + BigInt(value[i]!)
  return total.toString()
}

function postgresCell(kind: CellKind): (value: Uint8Array) => Value {
  if (kind === 'boolean')
    return pgBool
  if (kind === 'binary')
    return pgBinary
  return utf8
}

const MYSQL_TYPES: Record<number, [name: string, kind: CellKind]> = {
  0: ['decimal', 'number'], 1: ['tinyint', 'number'], 2: ['smallint', 'number'], 3: ['int', 'number'], 4: ['float', 'number'], 5: ['double', 'number'],
  6: ['null', 'text'], 7: ['timestamp', 'date'], 8: ['bigint', 'number'], 9: ['mediumint', 'number'], 10: ['date', 'date'], 11: ['time', 'date'],
  12: ['datetime', 'date'], 13: ['year', 'number'], 16: ['bit', 'number'], 242: ['vector', 'binary'], 245: ['json', 'json'], 246: ['decimal', 'number'],
  247: ['enum', 'text'], 248: ['set', 'text'], 255: ['geometry', 'binary'],
}

function mysqlType(type: number, flags: number, length: number): { type: string, kind: CellKind } {
  const known = MYSQL_TYPES[type]
  if (known) {
    const unsigned = flags & 32 && known[1] === 'number' && type !== 13 && type !== 16
    // `BOOLEAN` is a tinyint(1), and only its width tells.
    return { type: type === 1 && length === 1 ? 'tinyint(1)' : known[0] + (unsigned ? ' unsigned' : ''), kind: known[1] }
  }
  if (flags & 256)
    return { type: 'enum', kind: 'text' }
  if (flags & 2048)
    return { type: 'set', kind: 'text' }
  const large = type >= 249 && type <= 252
  // Bun leaves out the character set, the one thing that tells BLOB from TEXT with a binary collation.
  return { type: flags & 128 ? (large ? 'blob' : 'binary') : large ? 'text' : type === 254 ? 'char' : 'varchar', kind: 'text' }
}

function mysqlCell(column: ResultColumn): (value: Uint8Array) => Value {
  if (column.type === 'bit')
    return mysqlBit
  if (column.kind === 'binary')
    return identityBytes
  return column.type === 'blob' || column.type === 'binary' ? textOrBytes : utf8
}

const strict = new TextDecoder('utf-8', { fatal: true })

/** Text where the bytes are text, else the bytes. */
function textOrBytes(value: Uint8Array): Value {
  if (value.includes(0))
    return value
  try {
    return strict.decode(value)
  }
  catch {
    return value
  }
}

/** Nobody at the address and nobody by that name look the same to the client, so this names what to check. */
function unreachable(error: unknown, target: ConnectionTarget): EngineFailure {
  if (!/CONNECTION_REFUSED$/.test((error as { code?: string }).code ?? ''))
    return failure(error, '')
  const place = `${target.remoteHost || target.host || 'localhost'}:${target.port || defaultPortOf(target.engine)}`
  return new EngineFailure({ message: `Nothing answers at ${place}. Check that the server is running and the address is right.`, code: 'UNREACHABLE' })
}

function failure(error: unknown, sql: string): EngineFailure {
  if (error instanceof EngineFailure)
    return error
  const { message, code, errno, position, sqlState } = error as Error & { code?: string, errno?: string | number, position?: string, sqlState?: string }
  const known: Record<string, string> = {
    ERR_POSTGRES_CONNECTION_CLOSED: 'The server closed the connection.',
    ERR_MYSQL_CONNECTION_CLOSED: 'The server closed the connection.',
    ERR_POSTGRES_CONNECTION_TIMEOUT: 'The server did not answer within 10 seconds.',
    ERR_MYSQL_CONNECTION_TIMEOUT: 'The server did not answer within 10 seconds.',
  }
  const offset = position ? offsetOfCharacter(sql, Number(position) - 1) : mysqlOffset(message, sql)
  return new EngineFailure({
    message: known[code ?? ''] ?? message,
    code: String(errno && typeof errno !== 'object' ? errno : sqlState ?? code ?? ''),
    ...(offset === undefined ? {} : { offset }),
  })
}

/** MySQL names no position, but quotes the text from the mistake on and says which line it is on. */
function mysqlOffset(message: string, sql: string): number | undefined {
  const [, near, line] = /near '([\s\S]*)' at line (\d+)$/.exec(message) ?? []
  if (near === undefined) {
    const name = /^Unknown (?:column|table) '(?:.*\.)?(.+?)'|^Table '(?:.*\.)?(.+?)' doesn't exist|^FUNCTION (?:.*\.)?(\S+) does not exist/.exec(message)
    const found = name ? sql.indexOf(name[1] ?? name[2] ?? name[3]!) : -1
    return found >= 0 ? found : undefined
  }
  if (!near)
    return sql.length
  // Everything from the mistake to the end, unless that was too long to quote. The same words may stand earlier on the line.
  if (sql.endsWith(near))
    return sql.length - near.length
  const lineStart = sql.split('\n').slice(0, Number(line) - 1).join('\n').length
  const found = sql.indexOf(near, lineStart)
  return found >= 0 ? found : lineStart
}
