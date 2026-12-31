import type { CatalogTable, SupportedDialect } from 'bun-query-builder/inspect'
import { quoteName, quoteTable, quoteValue } from './select'

const BINARY_TYPE = /blob|bytea|binary|varbinary|geometry|vector/i
const NUMERIC_TYPE = /int|real|floa|doub|dec|num|serial/i
const NUMERIC_TERM = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

export interface TableSearchPlan {
  sql: string
  columns: string[]
}

/** Builds a bounded, dialect-safe search query across non-masked columns of one table. */
export function buildTableSearchSql(
  table: CatalogTable,
  rawTerm: string,
  dialect: SupportedDialect,
  masked: ReadonlySet<string>,
  limit = 20,
): TableSearchPlan | null {
  const term = rawTerm.trim()
  if (!term)
    return null
  const isNum = NUMERIC_TERM.test(term)
  const escaped = `%${term.replace(/[!%_]/g, '!$&')}%`
  const pattern = quoteValue(escaped, dialect)

  const predicates: string[] = []
  const searched: string[] = []
  for (const col of table.columns) {
    if (searched.length >= 24)
      break
    if (masked.has(col.name.toLowerCase()))
      continue
    const type = col.type || ''
    if (BINARY_TYPE.test(type))
      continue
    const qCol = quoteName(col.name, dialect)
    if (NUMERIC_TYPE.test(type)) {
      if (isNum) {
        predicates.push(`${qCol} = ${term}`)
        searched.push(col.name)
      }
      continue
    }
    if (dialect === 'postgres')
      predicates.push(`${qCol}::text ILIKE ${pattern} ESCAPE '!'`)
    else if (dialect === 'sqlite')
      predicates.push(`CAST(${qCol} AS TEXT) LIKE ${pattern} ESCAPE '!'`)
    else
      predicates.push(`CAST(${qCol} AS CHAR) LIKE ${pattern} ESCAPE '!'`)
    searched.push(col.name)
  }

  if (!predicates.length)
    return null

  const ref = quoteTable({ schema: table.schema || null, name: table.name }, dialect)
  const selectCols = searched.map(name => quoteName(name, dialect)).join(', ')
  return {
    sql: `SELECT ${selectCols} FROM ${ref} WHERE ${predicates.join(' OR ')} LIMIT ${Math.max(1, Math.min(50, Math.trunc(limit)))}`,
    columns: searched,
  }
}
