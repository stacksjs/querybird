import type { ColumnMeta, StagedOperation, StagedValue } from '../sql/changes'
import type { TableRef } from '../sql/select'
import type { DynamoQueryRequest, DynamoQueryResponse } from './dynamodb'
import type { RedisKeyDetail, RedisKeyEntry } from './redis'
import type { Catalog, ConnectionTarget, DatabaseUser, EngineError, ExplainResult, ProcessInfo, RunEvent } from './types'

/** What the agent asks an engine process, and what comes back. */
export interface EngineRequests {
  open: { args: { target: ConnectionTarget }, result: { dialect: Catalog['dialect'], nonSql?: 'redis' | 'dynamodb', version: string, encrypted: boolean | null } }
  catalog: { args: { schemas?: string[] }, result: Catalog }
  /** Answers with events until `end`, then with nothing. */
  run: { args: { lane: string, sql: string, limit: number | null }, result: null }
  cancel: { args: { lane: string }, result: null }
  closeLane: { args: { lane: string }, result: null }
  /** Writes a query's whole result to a file. `table` is the one SQL inserts go into. */
  export: { args: { lane: string, sql: string, ordered: boolean, format: ExportFormat, path: string, table?: TableRef, maskedColumns?: string[] }, result: { rows: number, bytes: number } }
  value: { args: { ref: string }, result: { text: string } | { base64: string } | null }
  /** Applies staged row edits in one transaction; rolls back completely on conflict or error. */
  applyChanges: { args: { lane: string, operations: StagedOperation[] }, result: { applied: number, sql: string, ms: number } }
  /** Explains a single statement without running writes. */
  explain: { args: { lane: string, sql: string }, result: ExplainResult }
  /** Inserts imported rows in a single transaction. */
  importRows: { args: { lane: string, table: TableRef, columns: ColumnMeta[], rows: Record<string, StagedValue>[] }, result: { inserted: number, ms: number } }
  /** Lists active server processes/sessions. */
  processes: { args: Record<string, never>, result: { supported: boolean, processes: ProcessInfo[] } }
  /** Cancels or terminates a running process on the server. */
  killProcess: { args: { pid: string }, result: { killed: boolean } }
  /** Lists database users/roles. */
  users: { args: Record<string, never>, result: { supported: boolean, users: DatabaseUser[] } }
  /** Redis key tree operations (SCAN-only, never KEYS). */
  redisScan: { args: { pattern?: string, cursor?: string, count?: number }, result: { cursor: string, keys: RedisKeyEntry[] } }
  redisGet: { args: { key: string }, result: RedisKeyDetail }
  redisSet: { args: { key: string, type: string, value: unknown, ttl?: number | null }, result: { ok: true } }
  redisDel: { args: { key: string }, result: { deleted: number } }
  /** DynamoDB item browser operations. */
  dynamoQuery: { args: DynamoQueryRequest, result: DynamoQueryResponse }
  dynamoPut: { args: { table: string, item: Record<string, unknown> }, result: { ok: true } }
  dynamoDelete: { args: { table: string, key: Record<string, unknown> }, result: { ok: true } }
}
export const EXPORT_FORMATS = ['csv', 'json', 'sql'] as const
export type ExportFormat = typeof EXPORT_FORMATS[number]
export type EngineOperation = keyof EngineRequests

export interface EngineRequest<O extends EngineOperation = EngineOperation> { id: number, op: O, args: EngineRequests[O]['args'] }
export type EngineReply =
| { id: number, event: RunEvent }
| { id: number, result: unknown }
| { id: number, error: EngineError }

/** The conversation that reads the catalog and pages of tables. Each query tab has one of its own beside it. */
export const BROWSE = 'browse'
/** Counting a large table can take minutes, so it never holds up browsing. */
export const COUNT = 'count'
