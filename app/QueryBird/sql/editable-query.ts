import type { Catalog, SupportedDialect } from 'bun-query-builder/inspect'
import type { ResultColumn } from '../engines/types'
import { nameOf, tokenize } from './tokens'

export interface EditableQueryTarget {
  table: { schema: string | null, name: string }
  keyColumns: string[]
}

const DISQUALIFYING_WORDS = new Set(['JOIN', 'GROUP', 'UNION', 'INTERSECT', 'EXCEPT', 'DISTINCT', 'HAVING'])

/**
 * Determines whether a SELECT result maps 1-to-1 to a single keyed catalog table
 * so cells can be safely edited and staged via the same optimistic-lock path as Table tabs.
 */
export function editableTargetForQuery(
  sql: string | undefined,
  resultColumns: readonly ResultColumn[],
  catalog: Catalog | null,
  dialect: SupportedDialect,
): EditableQueryTarget | null {
  if (!sql || !resultColumns.length || !catalog?.tables.length)
    return null
  const tokens = tokenize(sql, dialect).filter(t => t.kind !== 'comment')
  if (!tokens.length || tokens[0]!.kind !== 'word' || tokens[0]!.text.toUpperCase() !== 'SELECT')
    return null

  let depth = 0
  let fromIndex = -1
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.text === '(') {
      depth++
      continue
    }
    if (tok.text === ')') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth > 0)
      continue
    if (tok.kind === 'word') {
      const upper = tok.text.toUpperCase()
      if (DISQUALIFYING_WORDS.has(upper))
        return null
      if (upper === 'FROM') {
        if (fromIndex >= 0)
          return null
        fromIndex = i
      }
    }
  }
  if (fromIndex < 0)
    return null

  const next = tokens[fromIndex + 1]
  if (!next || (next.kind !== 'word' && next.kind !== 'name'))
    return null

  let schema: string | null = null
  let tableName = nameOf(next)
  let afterTable = fromIndex + 2
  if (tokens[afterTable]?.text === '.' && tokens[afterTable + 1] && (tokens[afterTable + 1]!.kind === 'word' || tokens[afterTable + 1]!.kind === 'name')) {
    schema = tableName
    tableName = nameOf(tokens[afterTable + 1]!)
    afterTable += 2
  }
  // Skip optional alias (`AS alias` or bare `alias`) then reject comma joins (`FROM a, b`).
  if (tokens[afterTable]?.kind === 'word' && tokens[afterTable]!.text.toUpperCase() === 'AS')
    afterTable += 2
  else if (tokens[afterTable]?.kind === 'word' && !['WHERE', 'ORDER', 'LIMIT', 'OFFSET', 'FOR', 'FETCH'].includes(tokens[afterTable]!.text.toUpperCase()))
    afterTable += 1
  if (tokens[afterTable]?.text === ',')
    return null

  const lowerName = tableName.toLowerCase()
  const lowerSchema = schema?.toLowerCase() ?? null
  const found = catalog.tables.find(t =>
    t.kind === 'table'
    && t.name.toLowerCase() === lowerName
    && (lowerSchema ? t.schema.toLowerCase() === lowerSchema : (!catalog.schema || t.schema === catalog.schema)),
  ) ?? (!lowerSchema ? catalog.tables.find(t => t.kind === 'table' && t.name.toLowerCase() === lowerName) : undefined)
  if (!found)
    return null

  const keyColumns = found.primaryKey.length
    ? found.primaryKey
    : (found.indexes.find(idx => idx.unique && !idx.partial && idx.columns.every(c => found.columns.some(col => col.name === c && !col.nullable)))?.columns ?? [])
  if (!keyColumns.length)
    return null

  const colNames = resultColumns.map(c => c.name)
  if (new Set(colNames).size !== colNames.length)
    return null
  const resultSet = new Set(colNames.map(c => c.toLowerCase()))
  if (!keyColumns.every(k => resultSet.has(k.toLowerCase())))
    return null

  return {
    table: { schema: found.schema || null, name: found.name },
    keyColumns,
  }
}
