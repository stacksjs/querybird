import type { SupportedDialect } from 'bun-query-builder/inspect'
import type { CellKind } from '../engines/types'
import type { TableRef } from './select'
import { EngineFailure } from '../engines/errors'
import { quoteName, quoteTable, quoteValue } from './select'

export type StagedValue = string | null

export interface ColumnMeta {
  name: string
  kind: CellKind
}

export interface StagedOperation {
  kind: 'insert' | 'update' | 'delete'
  table: TableRef
  /** Primary key or non-null unique key columns. Empty means read-only in the grid. */
  keyColumns: string[]
  columns: ColumnMeta[]
  /** Original row values (at least key columns + changed columns) for optimistic conflict checks. */
  before?: Record<string, StagedValue>
  /** New column values for insert or update. */
  after?: Record<string, StagedValue>
}

export interface ChangePlan {
  statements: string[]
  sql: string
  partialWarning?: string
}

const EXACT_NUMBER = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i
const EXACT_BOOL = /^(?:true|false|0|1)$/i
const EXACT_HEX = /^0x[0-9a-f]*$/i

/** Formats an exact cell value as a SQL literal without passing through JS floats. */
export function sqlLiteral(value: StagedValue, kind: CellKind, dialect: SupportedDialect): string {
  if (value === null)
    return 'NULL'
  if (kind === 'number') {
    const trimmed = value.trim()
    if (EXACT_NUMBER.test(trimmed))
      return trimmed
  }
  else if (kind === 'boolean') {
    const trimmed = value.trim()
    if (EXACT_BOOL.test(trimmed)) {
      const truthy = trimmed === '1' || trimmed.toLowerCase() === 'true'
      return dialect === 'postgres' ? (truthy ? 'TRUE' : 'FALSE') : (truthy ? '1' : '0')
    }
  }
  else if (kind === 'binary') {
    const trimmed = value.trim()
    if (EXACT_HEX.test(trimmed)) {
      const hex = trimmed.slice(2)
      return dialect === 'postgres' ? `'\\x${hex}'` : `X'${hex}'`
    }
  }
  return quoteValue(value, dialect)
}

function matchCondition(column: string, value: StagedValue, kind: CellKind, dialect: SupportedDialect): string {
  const col = quoteName(column, dialect)
  if (value === null)
    return `${col} IS NULL`
  // PostgreSQL's `json` type (unlike `jsonb`) has no `=` operator; comparing as text is exact and safe for both.
  if (dialect === 'postgres' && kind === 'json')
    return `${col}::text = ${quoteValue(value, dialect)}`
  return `${col} = ${sqlLiteral(value, kind, dialect)}`
}

function kindMap(columns: ColumnMeta[]): Map<string, CellKind> {
  return new Map(columns.map(column => [column.name, column.kind]))
}

function requireRowKey(op: StagedOperation): void {
  if (!op.keyColumns.length)
    throw new EngineFailure({ message: `Table ${op.table.name} has no primary or unique key, so rows cannot be edited safely in the grid.`, code: 'NO_KEY' })
  if (!op.before)
    throw new EngineFailure({ message: 'Original row values are required to safely match the row.', code: 'MISSING_ORIGINAL' })
  for (const key of op.keyColumns) {
    if (!(key in op.before) || op.before[key] === undefined)
      throw new EngineFailure({ message: `Key column ${key} is missing its original value.`, code: 'MISSING_KEY_VALUE' })
  }
}

/**
 * Generates one safe DML statement:
 * - UPDATE and DELETE require a key and match BOTH key columns and original values,
 *   so concurrent edits fail cleanly with affected !== 1 instead of clobbering data.
 */
export function changeSql(op: StagedOperation, dialect: SupportedDialect, cachedKinds?: Map<string, CellKind>): string {
  const table = quoteTable(op.table, dialect)
  const kinds = cachedKinds ?? kindMap(op.columns)

  if (op.kind === 'insert') {
    const entries = Object.entries(op.after ?? {}).filter(([, value]) => value !== undefined)
    if (!entries.length)
      return (dialect === 'mysql' || dialect === 'singlestore' || dialect === 'vitess') ? `INSERT INTO ${table} () VALUES ()` : `INSERT INTO ${table} DEFAULT VALUES`
    const cols = entries.map(([name]) => quoteName(name, dialect)).join(', ')
    const vals = entries.map(([name, value]) => sqlLiteral(value, kinds.get(name) ?? 'text', dialect)).join(', ')
    return `INSERT INTO ${table} (${cols}) VALUES (${vals})`
  }

  requireRowKey(op)
  const before = op.before!
  const keySet = new Set(op.keyColumns)

  if (op.kind === 'update') {
    const changed = Object.entries(op.after ?? {}).filter(([name, value]) => value !== undefined && (!(name in before) || before[name] !== value))
    if (!changed.length)
      throw new EngineFailure({ message: 'No columns were changed in this update.', code: 'EMPTY_CHANGE' })
    const setSql = changed.map(([name, value]) => `${quoteName(name, dialect)} = ${sqlLiteral(value, kinds.get(name) ?? 'text', dialect)}`).join(', ')
    // Match every key column AND every original value provided (skipping binary blobs).
    const whereCols = new Set<string>([...op.keyColumns, ...Object.keys(before)])
    const whereParts: string[] = []
    for (const col of whereCols) {
      const kind = kinds.get(col) ?? 'text'
      if (kind === 'binary' && !keySet.has(col))
        continue
      if (col in before)
        whereParts.push(matchCondition(col, before[col]!, kind, dialect))
    }
    return `UPDATE ${table} SET ${setSql} WHERE ${whereParts.join(' AND ')}`
  }

  // delete
  const whereCols = new Set<string>([...op.keyColumns, ...Object.keys(before)])
  const whereParts: string[] = []
  for (const col of whereCols) {
    const kind = kinds.get(col) ?? 'text'
    if (kind === 'binary' && !keySet.has(col))
      continue
    if (col in before)
      whereParts.push(matchCondition(col, before[col]!, kind, dialect))
  }
  return `DELETE FROM ${table} WHERE ${whereParts.join(' AND ')}`
}

/** Builds the full reviewable transaction SQL for a batch of staged operations. */
export function changeScript(ops: StagedOperation[], dialect: SupportedDialect): ChangePlan {
  if (!Array.isArray(ops))
    throw new EngineFailure({ message: 'Staged operations must be an array.', code: 'INVALID_OPERATION' })
  let prevCols: ColumnMeta[] | undefined
  let prevMap: Map<string, CellKind> | undefined
  const statements = ops.map((op) => {
    if (!op || !op.table?.name || !Array.isArray(op.columns))
      throw new EngineFailure({ message: 'Each staged operation must include table and columns metadata.', code: 'INVALID_OPERATION' })
    if (op.columns !== prevCols) {
      prevCols = op.columns
      prevMap = kindMap(op.columns)
    }
    return changeSql(op, dialect, prevMap)
  })
  const sql = statements.length ? `BEGIN;\n${statements.map(s => `${s};`).join('\n')}\nCOMMIT;` : ''
  const partialWarning = dialect === 'singlestore' || dialect === 'vitess'
    ? 'This database can span shards, so a failure partway through may leave earlier statements applied.'
    : undefined
  return { statements, sql, ...(partialWarning ? { partialWarning } : {}) }
}

/** Computes the inverse operations to undo a previously applied change set. */
export function invertOperations(ops: StagedOperation[]): StagedOperation[] {
  const inverted: StagedOperation[] = []
  for (let index = ops.length - 1; index >= 0; index--) {
    const op = ops[index]!
    if (op.kind === 'update' && op.before && op.after) {
      const currentRow: Record<string, StagedValue> = { ...op.before, ...op.after }
      const revertTo: Record<string, StagedValue> = {}
      for (const col of Object.keys(op.after)) {
        if (col in op.before)
          revertTo[col] = op.before[col]!
      }
      inverted.push({ ...op, kind: 'update', before: currentRow, after: revertTo })
    }
    else if (op.kind === 'delete' && op.before) {
      inverted.push({ ...op, kind: 'insert', before: undefined, after: { ...op.before } })
    }
    else if (op.kind === 'insert' && op.after) {
      const hasAllKeys = op.keyColumns.length > 0 && op.keyColumns.every(key => key in op.after! && op.after![key] !== null)
      if (!hasAllKeys)
        throw new EngineFailure({ message: `Cannot undo insert into ${op.table.name} because its key value was not known at insert time.`, code: 'CANNOT_UNDO' })
      inverted.push({ ...op, kind: 'delete', before: { ...op.after }, after: undefined })
    }
  }
  return inverted
}
