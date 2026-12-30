import type { TableRef } from '../sql/select'
import type { Catalog, ConnectionTarget, EngineError, RunEvent } from './types'

/** What the agent asks an engine process, and what comes back. */
export interface EngineRequests {
  open: { args: { target: ConnectionTarget }, result: { dialect: Catalog['dialect'], version: string, encrypted: boolean | null } }
  catalog: { args: { schemas?: string[] }, result: Catalog }
  /** Answers with events until `end`, then with nothing. */
  run: { args: { lane: string, sql: string, limit: number | null }, result: null }
  cancel: { args: { lane: string }, result: null }
  closeLane: { args: { lane: string }, result: null }
  /** Writes a query's whole result to a file. `table` is the one SQL inserts go into. */
  export: { args: { lane: string, sql: string, ordered: boolean, format: ExportFormat, path: string, table?: TableRef }, result: { rows: number, bytes: number } }
  value: { args: { ref: string }, result: { text: string } | { base64: string } | null }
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
