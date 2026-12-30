import type { SupportedDialect } from 'bun-query-builder/inspect'
import { scanStatements } from 'bun-query-builder/inspect'
import { EngineFailure } from '../engines/errors'

/**
 * SQL that only reads a table. A condition someone typed becomes part of it,
 * so the finished text is checked to still be one query that reads.
 */
export function browseSql(build: (dialect: SupportedDialect) => string, dialect: SupportedDialect): string {
  const sql = build(dialect)
  const statements = scanStatements(sql, dialect)
  if (statements.length !== 1 || statements[0]!.kind !== 'read' || statements[0]!.sql.length !== sql.trim().length)
    throw new EngineFailure({ message: 'The filter is not a single condition.', code: 'BAD_FILTER' })
  return sql
}
