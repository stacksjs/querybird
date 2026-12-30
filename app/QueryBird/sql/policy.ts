import type { ScannedStatement, SupportedDialect } from 'bun-query-builder/inspect'
import type { AccessMode } from '../connection'
import { scanStatements } from 'bun-query-builder/inspect'

export interface StatementReview {
  /** `ask` lists what would change, for someone to agree to first. */
  verdict: 'run' | 'ask' | 'refuse'
  reason?: string
  writes: { sql: string, everyRow: boolean }[]
}

const RESETS_READ_ONLY = /read[_\s]*only|read\s+write|\brole\b|authorization|query_only|writable_schema/i

/** Policy check over already-scanned statements, avoiding duplicate SQL lexing. */
export function reviewStatements(statements: readonly ScannedStatement[], mode: AccessMode): StatementReview {
  const writes = statements.filter(({ kind }) => kind === 'write' || kind === 'schema' || kind === 'unknown')
    .map(({ sql: text, everyRow }) => ({ sql: text, everyRow }))
  if (mode === 'readonly') {
    if (writes.length > 0)
      return { verdict: 'refuse', reason: 'This connection is read-only, and the statement could change something.', writes }
    if (statements.some(({ kind, sql: text }) => (kind === 'session' || kind === 'transaction') && RESETS_READ_ONLY.test(text)))
      return { verdict: 'refuse', reason: 'This connection is read-only, and the statement would switch that off.', writes: [] }
    return { verdict: 'run', writes: [] }
  }
  // A change to every row is asked about even where writing is otherwise free.
  const ask = mode === 'confirm' ? writes.length > 0 : writes.some(({ everyRow }) => everyRow)
  return { verdict: ask ? 'ask' : 'run', writes }
}

/**
 * What a script may do on a connection. This reads the text and is the second
 * lock: the database's own read-only session is the first.
 */
export function reviewScript(sql: string, dialect: SupportedDialect, mode: AccessMode): StatementReview {
  return reviewStatements(scanStatements(sql, dialect), mode)
}
