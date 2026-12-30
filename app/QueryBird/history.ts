import type { ConnectionRow } from './connections'
import type { RunEvent } from './engines/types'
import type { RunSource, RunStatus } from './workspace'
import { transaction } from '@stacksjs/orm'
import QueryRun from '../Models/Desktop/QueryRun'

const KEPT_RUNS = 5000
/** A pasted import can be megabytes long; the history keeps enough to recognise it. */
const KEPT_CHARACTERS = 100_000

const SENSITIVE_ASSIGNMENT = /\b(password|passwd|secret|token|api_key|apikey|access_key|private_key|passphrase|auth_token|payment_token)\b(\s*=\s*)'(?:''|[^'])*'/gi

/** Masks inline string literals assigned to sensitive column names before storing query history (Section 5 & Rule 10). */
export function sanitizeSqlForHistory(sql: string): string {
  const bounded = sql.length > KEPT_CHARACTERS + 256 ? sql.slice(0, KEPT_CHARACTERS + 256) : sql
  return bounded.replace(SENSITIVE_ASSIGNMENT, `$1$2'••••••••'`).slice(0, KEPT_CHARACTERS)
}

/** Buffers statement runs during streaming so SQLite commits happen once off the hot path. */
export function recordRunsBuffered(connection: ConnectionRow, source: RunSource): { observe: (event: RunEvent) => void, flush: () => void } {
  const pending: Record<string, unknown>[] = []
  let sql = ''
  let startedAt = ''
  const enqueue = (status: RunStatus, facts: Record<string, unknown>): void => {
    if (sql)
      pending.push({ body: sanitizeSqlForHistory(sql), status, source, startedAt, connection_id: connection.id, ...facts })
    sql = ''
  }
  return {
    observe(event) {
      if (event.t === 'statement') {
        sql = event.sql
        startedAt = new Date().toISOString()
      }
      else if (event.t === 'done') {
        enqueue('ok', { durationMs: Math.round(event.ms), rowCount: event.rows, ...(event.affected === null ? {} : { affectedRows: event.affected }) })
      }
      else if (event.t === 'error') {
        enqueue(event.cancelled ? 'cancelled' : 'failed', { durationMs: Math.round(event.ms), errorMessage: event.message.slice(0, 4000), ...(event.code ? { errorCode: event.code.slice(0, 40) } : {}) })
      }
    },
    flush() {
      if (!pending.length)
        return
      const batch = pending.splice(0, pending.length)
      if (batch.length === 1) {
        QueryRun.create(batch[0] as never)
        return
      }
      transaction(() => {
        for (const row of batch)
          QueryRun.create(row as never)
      })
    },
  }
}

/** Watches a script's events and writes one line of history for each statement that ran. */
export function recordRuns(connection: ConnectionRow, source: RunSource): (event: RunEvent) => void {
  const { observe, flush } = recordRunsBuffered(connection, source)
  return (event) => {
    observe(event)
    if (event.t === 'done' || event.t === 'error')
      flush()
  }
}

/** Keeps the newest runs of a connection. Called when it opens, so a busy day is never trimmed while it is being used. */
export function pruneHistory(connection: ConnectionRow): void {
  const oldest = QueryRun.where('connection_id', connection.id).orderByDesc('id').skip(KEPT_RUNS).first()
  if (oldest)
    QueryRun.where('connection_id', connection.id).where('id', '<=', oldest.id).delete()
}
