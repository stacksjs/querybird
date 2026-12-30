import type { Catalog, CatalogRunner, SupportedDialect } from 'bun-query-builder/inspect'
import type { Engine } from '../connection'
import type { DynamoApi } from './dynamodb'
import type { RedisApi } from './redis'

/** What an engine process needs to open a database. The password travels only over the pipe to that process. */
export interface ConnectionTarget {
  engine: Engine
  file?: string
  host?: string
  /** Original remote hostname before SSH tunnel rewriting to 127.0.0.1 (used for TLS SNI and locality checks). */
  remoteHost?: string
  port?: number
  username?: string
  password?: string
  database?: string
  tls: 'off' | 'prefer' | 'require' | 'verify'
  /** The database itself refuses writes, as well as QueryBird. */
  readonly: boolean
}

/** A value as an engine reads it: exactly the text the database writes, because a JavaScript number would round some of them. */
export type Value = string | null | Uint8Array

/** A value on its way to the window. One too long to draw arrives shortened, with a `ref` that fetches the rest. */
export type Cell = string | null | LongCell | BinaryCell
export interface LongCell { text: string, length: number, ref: string }
export interface BinaryCell { bytes: number, hex: string, ref: string }

export type CellKind = 'text' | 'number' | 'boolean' | 'date' | 'json' | 'binary'
export interface ResultColumn { name: string, type: string, kind: CellKind }

export interface EngineError {
  message: string
  code?: string
  /** Where in the statement the database found the mistake, counted in characters from 0. */
  offset?: number
  /** Which staged operation failed during `applyChanges` (0-based). */
  operationIndex?: number
  cancelled?: boolean
}

export interface ProcessInfo {
  id: string
  user: string
  database: string
  state: string
  query: string
  host: string
  time: string
}

export interface DatabaseUser {
  name: string
  host?: string
  superuser?: boolean
  canLogin?: boolean
  locked?: boolean
  detail?: string
}

export interface ExplainResult {
  format: 'json' | 'table'
  raw: unknown
  columns?: ResultColumn[]
  rows?: Cell[][]
  ms: number
}

export interface ResultSet {
  columns: ResultColumn[]
  rows: Value[][]
  /** Rows a write changed, or null for a statement that returned rows. */
  affected: number | null
}

/** One line of the stream a running query sends. */
export type RunEvent =
| { t: 'statement', index: number, start: number, end: number, sql: string }
| { t: 'columns', columns: ResultColumn[] }
| { t: 'rows', rows: Cell[][] }
| { t: 'done', rows: number, affected: number | null, ms: number, more: boolean }
| ({ t: 'error' } & EngineError & { ms: number })
| { t: 'end', transaction: boolean }

/** One conversation with a database: its temporary tables, settings and transaction are its own. */
export interface Session {
  query: (sql: string) => Promise<ResultSet>
  /**
   * The same query a part at a time, for results that may not fit in memory.
   * `ordered` says the query sorts by a key, so a database without cursors can
   * be asked for one stretch after another.
   */
  parts: (sql: string, size: number, ordered: boolean) => AsyncGenerator<ResultSet>
  /** Rows as objects, for the catalog reader. */
  objects: CatalogRunner
  cancel: () => Promise<void>
  close: () => Promise<void>
}

/** An open database. Several sessions of it can run at the same time, except on SQLite. */
export interface EngineConnection {
  dialect: SupportedDialect
  /** Set for non-SQL engines so the worker and actions skip SQL parsing and EXPLAIN QUERY PLAN. */
  nonSql?: 'redis' | 'dynamodb'
  version: string
  /** Whether the connection is encrypted, or null where there is no network. */
  encrypted: boolean | null
  /** Optional engine-specific catalog reader (used by Redis and DynamoDB). */
  customCatalog?: () => Promise<Catalog>
  redis?: RedisApi
  dynamo?: DynamoApi
  session: () => Promise<Session>
  close: () => Promise<void>
}

export type { Catalog, SupportedDialect }
