import type { CellKind, ConnectionTarget, EngineConnection, ResultColumn, ResultSet, Session, Value } from './types'
import { existsSync, statSync } from 'node:fs'
import { Database, SQLiteError } from 'bun:sqlite'
import { EngineFailure, offsetOfByte } from './errors'

/**
 * SQLite through Bun. A query runs to its end once started, so this lives in a
 * process of its own and is stopped by ending that process.
 */
export function openSqlite(target: ConnectionTarget): EngineConnection {
  const file = target.file ?? ''
  if (file !== ':memory:') {
    // SQLite would create an empty database for a mistyped name.
    if (!file || !existsSync(file))
      throw new EngineFailure({ message: `There is no file at ${file || 'an empty path'}.`, code: 'FILE_NOT_FOUND' })
    if (statSync(file).isDirectory())
      throw new EngineFailure({ message: `${file} is a folder, not a database.`, code: 'NOT_A_DATABASE' })
  }

  let database: Database
  let version: string
  try {
    database = new Database(file, { ...(target.readonly ? { readonly: true } : { readwrite: true }), safeIntegers: true })
    // Wait for another program's write instead of failing at once.
    database.run('PRAGMA busy_timeout = 5000')
    // Keep temp sort B-trees in RAM and enlarge the page cache for fast browsing and counting.
    try {
      database.run('PRAGMA temp_store = MEMORY')
      database.run('PRAGMA cache_size = -16000')
      if (file !== ':memory:')
        database.run('PRAGMA mmap_size = 268435456')
    }
    catch {
      // Restricted filesystems or older SQLite builds may decline tuning pragmas.
    }
    if (target.readonly)
      database.run('PRAGMA query_only = ON')
    else
      database.run('PRAGMA foreign_keys = ON')
    // The file is first read here, so this is where one that is not a database shows.
    const meta = database.query('SELECT sqlite_version() AS version, (SELECT count(*) FROM sqlite_master) AS n').get() as { version: string }
    version = String(meta.version)
  }
  catch (error) {
    throw failure(error, '')
  }

  const session: Session = {
    async query(sql) {
      try {
        return run(database, sql)
      }
      catch (error) {
        throw failure(error, sql)
      }
    },
    async* parts(sql, size) {
      try {
        yield* parts(database, sql, size)
      }
      catch (error) {
        throw failure(error, sql)
      }
    },
    objects: (sql, params) => database.query(sql).all(...params as string[]),
    cancel: async () => {},
    close: async () => {},
  }
  return {
    dialect: 'sqlite',
    version,
    encrypted: null,
    session: async () => session,
    close: async () => database.close(),
  }
}

function run(database: Database, sql: string): ResultSet {
  // `prepare`, not `query`: a cached statement keeps the columns of a table that has changed since.
  const statement = database.prepare(sql)
  try {
    if (statement.columnNames.length === 0) {
      const { changes } = statement.run()
      return { columns: [], rows: [], affected: changes }
    }
    const rawRows = statement.values() as unknown[][]
    const columns = columnsOf(statement.columnNames, statement, rawRows)
    const rows: Value[][] = new Array(rawRows.length)
    for (let i = 0; i < rawRows.length; i++) {
      const src = rawRows[i]!
      const mapped: Value[] = new Array(src.length)
      for (let j = 0; j < src.length; j++)
        mapped[j] = valueOf(src[j])
      rows[i] = mapped
    }
    return { columns, rows, affected: null }
  }
  finally {
    statement.finalize()
  }
}

function* parts(database: Database, sql: string, size: number): Generator<ResultSet> {
  const statement = database.prepare(sql)
  try {
    const names = statement.columnNames
    const uniqueNames = new Set(names).size === names.length
    const iterable = statement as unknown as { iterate?: () => IterableIterator<Record<string, unknown>> }
    if (uniqueNames && typeof iterable.iterate === 'function' && names.length > 0) {
      let columns: ResultColumn[] | null = null
      let batch: Value[][] = []
      let sampleRaw: unknown[][] = []
      let yielded = 0
      for (const rowObj of iterable.iterate()) {
        const mapped: Value[] = new Array(names.length)
        const raw: unknown[] | null = columns ? null : new Array(names.length)
        for (let j = 0; j < names.length; j++) {
          const val = rowObj[names[j]!]
          if (raw)
            raw[j] = val
          mapped[j] = valueOf(val)
        }
        if (raw && sampleRaw.length < 100)
          sampleRaw.push(raw)
        batch.push(mapped)
        if (batch.length >= size) {
          if (!columns) {
            columns = columnsOf(names, statement, sampleRaw)
            sampleRaw = []
          }
          yield { columns, rows: batch, affected: null }
          yielded++
          batch = []
        }
      }
      if (!columns)
        columns = columnsOf(names, statement, sampleRaw)
      if (batch.length || yielded === 0)
        yield { columns, rows: batch, affected: null }
      return
    }

    const allRows = statement.values() as unknown[][]
    if (!allRows.length) {
      yield { columns: columnsOf(names, statement, allRows), rows: [], affected: null }
      return
    }
    const columns = columnsOf(names, statement, allRows)
    for (let offset = 0; offset < allRows.length; offset += size) {
      const end = Math.min(offset + size, allRows.length)
      const chunk: Value[][] = new Array(end - offset)
      for (let i = offset; i < end; i++) {
        const src = allRows[i]!
        const mapped: Value[] = new Array(src.length)
        for (let j = 0; j < src.length; j++)
          mapped[j] = valueOf(src[j])
        chunk[i - offset] = mapped
      }
      yield { columns, rows: chunk, affected: null }
    }
  }
  finally {
    statement.finalize()
  }
}

function columnsOf(names: string[], statement: ReturnType<Database['prepare']>, rows: unknown[][]): ResultColumn[] {
  let declared: Array<string | null> = []
  try {
    declared = statement.declaredTypes
  }
  catch {
    // Some runtimes (e.g. Home v0.1.x) do not expose declaredTypes yet; kindOf() infers from row values.
  }
  return names.map((name, index) => {
    const type = declared[index] ?? ''
    return { name, type: type.toLowerCase(), kind: kindOf(type, rows, index) }
  })
}

function valueOf(value: unknown): Value {
  if (value === null || value === undefined)
    return null
  if (value instanceof Uint8Array)
    return value
  // Integers arrive as bigint, so a number is a REAL: 1.0 has to look different from 1.
  if (typeof value === 'number')
    return Number.isInteger(value) && Math.abs(value) < 1e15 ? value.toFixed(1) : String(value)
  return String(value)
}

/** SQLite types belong to values. The declared type decides where there is one, else the first value. */
function kindOf(declared: string, rows: unknown[][], index: number): CellKind {
  if (/bool/i.test(declared))
    return 'boolean'
  if (/date|time/i.test(declared))
    return 'date'
  if (/json/i.test(declared))
    return 'json'
  if (/int|real|floa|doub|dec|num/i.test(declared))
    return 'number'
  if (declared)
    return /blob/i.test(declared) ? 'binary' : 'text'
  const sampleLimit = Math.min(rows.length, 100)
  let value: unknown
  for (let r = 0; r < sampleLimit; r++) {
    const candidate = rows[r]![index]
    if (candidate !== null && candidate !== undefined) {
      value = candidate
      break
    }
  }
  return typeof value === 'bigint' || typeof value === 'number' ? 'number' : value instanceof Uint8Array ? 'binary' : 'text'
}

function failure(error: unknown, sql: string): EngineFailure {
  if (!(error instanceof SQLiteError))
    return new EngineFailure({ message: error instanceof Error ? error.message : String(error) })
  const message = error.code === 'SQLITE_NOTADB' ? 'This file is not a SQLite database, or it is encrypted.' : error.message
  return new EngineFailure({ message, code: error.code, ...(error.byteOffset >= 0 ? { offset: offsetOfByte(sql, error.byteOffset) } : {}) })
}
