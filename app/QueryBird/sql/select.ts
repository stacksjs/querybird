import type { SupportedDialect } from 'bun-query-builder/inspect'
import type { CellKind } from '../engines/types'

export const FILTER_OPERATORS = ['=', '!=', '<', '<=', '>', '>=', 'contains', 'not contains', 'starts with', 'ends with', 'in', 'between', 'is null', 'is not null'] as const
export type FilterOperator = typeof FILTER_OPERATORS[number]

export interface TableRef { schema: string | null, name: string }
export interface Filter { column: string, kind: CellKind, operator: FilterOperator, value?: string, to?: string }
export interface Sort { column: string, direction: 'asc' | 'desc' }
export interface KeysetColumn { column: string, kind: CellKind, direction: 'asc' | 'desc' }
export interface KeysetCursor { columns: KeysetColumn[], values: string[] }

export interface PageRequest {
  table: TableRef
  filters?: Filter[]
  /** A condition someone wrote themselves. It is wrapped in brackets, and checked to be one expression by the caller. */
  where?: string
  sorts?: Sort[]
  /** Added after the chosen sorting, so two pages never share or skip a row. */
  key?: string[]
  /** Keyset cursor from the last loaded row; replaces O(N) OFFSET with O(log N) index seek. */
  cursor?: KeysetCursor
  limit: number
  offset?: number
}

export function quoteName(name: string, dialect: SupportedDialect): string {
  return dialect === 'postgres' || dialect === 'sqlite' ? `"${name.replaceAll('"', '""')}"` : `\`${name.replaceAll('`', '``')}\``
}

export function quoteTable({ schema, name }: TableRef, dialect: SupportedDialect): string {
  return schema ? `${quoteName(schema, dialect)}.${quoteName(name, dialect)}` : quoteName(name, dialect)
}

const UTF8_ENCODER = new TextEncoder()
const HEX_LUT = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

/**
 * A typed-in value as SQL. It is written into the statement instead of bound,
 * so what the history shows is exactly what ran.
 */
export function quoteValue(value: string, dialect: SupportedDialect): string {
  if (dialect === 'postgres') {
    // The way libpq does it, right whatever `standard_conforming_strings` says.
    const quoted = value.replaceAll('\'', '\'\'')
    return value.includes('\\') ? `E'${quoted.replaceAll('\\', '\\\\')}'` : `'${quoted}'`
  }
  if (dialect === 'sqlite')
    return `'${value.replaceAll('\'', '\'\'')}'`
  // Whether MySQL reads a backslash as an escape depends on a setting, so a value with one is sent as bytes.
  return value.includes('\\') ? `_utf8mb4 X'${hexOf(UTF8_ENCODER.encode(value))}'` : `'${value.replaceAll('\'', '\'\'')}'`
}

/** Written without Node's Buffer, because the page builds SQL too. */
function hexOf(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++)
    out += HEX_LUT[bytes[i]!]!
  return out
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
const BOOL_LITERAL = /^(?:true|false)$/i

function operand(value: string, kind: CellKind, dialect: SupportedDialect): string {
  // A bare number keeps every digit; quoted, MySQL would compare it as a rounded one.
  if (kind === 'number') {
    const trimmed = value.trim()
    if (NUMBER.test(trimmed))
      return trimmed
  }
  else if (kind === 'boolean' && dialect !== 'postgres') {
    const trimmed = value.trim()
    if (BOOL_LITERAL.test(trimmed))
      return trimmed.toLowerCase() === 'true' ? '1' : '0'
  }
  return quoteValue(value, dialect)
}

/** `LIKE` with the typed text taken literally. */
function like(column: string, value: string, before: string, after: string, dialect: SupportedDialect, not = ''): string {
  const pattern = quoteValue(before + value.replace(/[!%_]/g, '!$&') + after, dialect)
  return dialect === 'postgres' ? `${column}::text ${not}ILIKE ${pattern} ESCAPE '!'` : `${column} ${not}LIKE ${pattern} ESCAPE '!'`
}

export function filterSql(filter: Filter, dialect: SupportedDialect): string {
  const column = quoteName(filter.column, dialect)
  const value = filter.value ?? ''
  switch (filter.operator) {
    case 'is null': return `${column} IS NULL`
    case 'is not null': return `${column} IS NOT NULL`
    case 'contains': return like(column, value, '%', '%', dialect)
      // Without the second half, rows with no value at all would disappear too.
    case 'not contains': return `(${like(column, value, '%', '%', dialect, 'NOT ')} OR ${column} IS NULL)`
    case 'starts with': return like(column, value, '', '%', dialect)
    case 'ends with': return like(column, value, '%', '', dialect)
    case 'between': return `${column} BETWEEN ${operand(value, filter.kind, dialect)} AND ${operand(filter.to ?? '', filter.kind, dialect)}`
    case 'in': {
      const values = value.split(',').map(part => part.trim()).filter(Boolean)
      return values.length ? `${column} IN (${values.map(part => operand(part, filter.kind, dialect)).join(', ')})` : '1 = 0'
    }
    default: {
      if (!FILTER_OPERATORS.includes(filter.operator))
        throw new Error(`Unknown filter: ${filter.operator}`)
      return `${column} ${filter.operator === '!=' ? '<>' : filter.operator} ${operand(value, filter.kind, dialect)}`
    }
  }
}

export function cursorSql(cursor: KeysetCursor | undefined, dialect: SupportedDialect): string {
  if (!cursor || !cursor.columns.length || cursor.columns.length !== cursor.values.length)
    return ''
  const cols = cursor.columns.map(c => quoteName(c.column, dialect))
  const vals = cursor.columns.map((c, i) => operand(cursor.values[i]!, c.kind, dialect))
  const allAsc = cursor.columns.every(c => c.direction !== 'desc')
  const allDesc = cursor.columns.every(c => c.direction === 'desc')
  if (allAsc || allDesc) {
    const op = allDesc ? '<' : '>'
    return cols.length === 1
      ? `${cols[0]} ${op} ${vals[0]}`
      : `(${cols.join(', ')}) ${op} (${vals.join(', ')})`
  }
  const branches: string[] = []
  for (let i = 0; i < cols.length; i++) {
    const eqs: string[] = []
    for (let j = 0; j < i; j++)
      eqs.push(`${cols[j]} = ${vals[j]}`)
    const op = cursor.columns[i]!.direction === 'desc' ? '<' : '>'
    eqs.push(`${cols[i]} ${op} ${vals[i]}`)
    branches.push(`(${eqs.join(' AND ')})`)
  }
  return `(${branches.join(' OR ')})`
}

function conditions(request: Pick<PageRequest, 'filters' | 'where' | 'cursor'>, dialect: SupportedDialect): string {
  const parts = (request.filters ?? []).map(filter => filterSql(filter, dialect))
  // On lines of its own, so a comment at its end cannot swallow the bracket.
  if (request.where?.trim())
    parts.push(`(\n${request.where.trim()}\n)`)
  const keyset = cursorSql(request.cursor, dialect)
  if (keyset)
    parts.push(keyset)
  return parts.length ? `\nWHERE ${parts.join('\n  AND ')}` : ''
}

/** Every row that matches, in order. */
export function selectSql(request: Omit<PageRequest, 'limit' | 'offset'>, dialect: SupportedDialect): string {
  const sorts = request.sorts ?? []
  const order = [
    ...sorts.map(({ column, direction }) => `${quoteName(column, dialect)} ${direction === 'desc' ? 'DESC' : 'ASC'}`),
    ...(request.key ?? []).filter(column => !sorts.some(sort => sort.column === column)).map(column => quoteName(column, dialect)),
  ]
  return `SELECT * FROM ${quoteTable(request.table, dialect)}${conditions(request, dialect)}${order.length ? `\nORDER BY ${order.join(', ')}` : ''}`
}

export function pageSql(request: PageRequest, dialect: SupportedDialect): string {
  const hasCursor = Boolean(request.cursor?.columns.length && request.cursor.columns.length === request.cursor.values.length)
  return `${selectSql(request, dialect)}\nLIMIT ${Math.trunc(request.limit)}${!hasCursor && request.offset ? ` OFFSET ${Math.trunc(request.offset)}` : ''}`
}

export function countSql(request: Pick<PageRequest, 'table' | 'filters' | 'where'>, dialect: SupportedDialect): string {
  return `SELECT COUNT(*) AS ${quoteName('count', dialect)} FROM ${quoteTable(request.table, dialect)}${conditions(request, dialect)}`
}
