import type { Catalog, CatalogColumn, CatalogIndex, CatalogTable, SupportedDialect } from 'bun-query-builder/inspect'
import { quoteName } from './select'
import { structureSql, tableDdlSql } from './structure'

export interface ColumnChange {
  name: string
  fromType: string
  toType: string
  fromNullable: boolean
  toNullable: boolean
  fromDefault: string | null
  toDefault: string | null
}

export interface TableSchemaDiff {
  schema: string
  name: string
  addedColumns: CatalogColumn[]
  removedColumns: CatalogColumn[]
  changedColumns: ColumnChange[]
  addedIndexes: CatalogIndex[]
  removedIndexes: CatalogIndex[]
}

export interface CatalogDiffResult {
  addedTables: { schema: string, name: string, kind: CatalogTable['kind'], columnCount: number }[]
  removedTables: { schema: string, name: string, kind: CatalogTable['kind'], columnCount: number }[]
  changedTables: TableSchemaDiff[]
  syncSql: string
  summary: { addedTables: number, removedTables: number, changedTables: number, identical: boolean }
}

function normalizedTableKey(table: CatalogTable, defaultSchema: string | null | undefined): string {
  const schema = table.schema && table.schema !== (defaultSchema ?? '') ? table.schema.toLowerCase() : ''
  return `${schema}\0${table.name.toLowerCase()}`
}

function isUserIndex(index: CatalogIndex, dialect: SupportedDialect): boolean {
  if (!index.name || !index.columns?.length || index.primary)
    return false
  if (dialect === 'sqlite' && index.name.startsWith('sqlite_autoindex_'))
    return false
  return true
}

function normType(type: string | null | undefined): string {
  return (type ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function normDefault(val: string | null | undefined): string | null {
  if (val === null || val === undefined || String(val).trim() === '')
    return null
  return String(val).trim()
}

/**
 * Compares two catalogs (`from` -> `to`) and builds a structured table/column/index diff
 * along with reviewable, dialect-quoted sync SQL (never executed automatically).
 */
export function diffCatalogs(from: Catalog, to: Catalog, dialect: SupportedDialect): CatalogDiffResult {
  const fromMap = new Map<string, CatalogTable>()
  for (const t of from.tables)
    fromMap.set(normalizedTableKey(t, from.schema), t)

  const toMap = new Map<string, CatalogTable>()
  for (const t of to.tables)
    toMap.set(normalizedTableKey(t, to.schema), t)

  const addedTables: CatalogDiffResult['addedTables'] = []
  const removedTables: CatalogDiffResult['removedTables'] = []
  const changedTables: TableSchemaDiff[] = []
  const sqlParts: string[] = []

  for (const [key, table] of toMap) {
    if (!fromMap.has(key)) {
      addedTables.push({ schema: table.schema, name: table.name, kind: table.kind, columnCount: table.columns.length })
      if (table.kind === 'table')
        sqlParts.push(tableDdlSql(table, dialect))
      else
        sqlParts.push(`-- Added ${table.kind}: ${table.schema ? `${table.schema}.` : ''}${table.name}`)
    }
  }

  for (const [key, table] of fromMap) {
    if (!toMap.has(key)) {
      removedTables.push({ schema: table.schema, name: table.name, kind: table.kind, columnCount: table.columns.length })
      const ref = { schema: table.schema && table.schema !== from.schema ? table.schema : null, name: table.name }
      if (table.kind === 'table')
        sqlParts.push(`${structureSql({ kind: 'drop-table', table: ref }, dialect)};`)
      else
        sqlParts.push(`-- Removed ${table.kind}: ${table.schema ? `${table.schema}.` : ''}${table.name}`)
    }
  }

  for (const [key, fromTable] of fromMap) {
    const toTable = toMap.get(key)
    if (!toTable || fromTable.kind !== 'table' || toTable.kind !== 'table')
      continue

    const fromCols = new Map(fromTable.columns.map(c => [c.name.toLowerCase(), c]))
    const toCols = new Map(toTable.columns.map(c => [c.name.toLowerCase(), c]))

    const addedColumns: CatalogColumn[] = []
    const removedColumns: CatalogColumn[] = []
    const changedColumns: ColumnChange[] = []

    const ref = { schema: toTable.schema && toTable.schema !== to.schema ? toTable.schema : null, name: toTable.name }
    const tableSql: string[] = []

    for (const [cKey, col] of toCols) {
      const prev = fromCols.get(cKey)
      if (!prev) {
        addedColumns.push(col)
        try {
          tableSql.push(`${structureSql({
            kind: 'add-column',
            table: ref,
            name: col.name,
            type: col.type || 'TEXT',
            nullable: col.nullable,
            defaultValue: col.default,
          }, dialect)};`)
        }
        catch {
          tableSql.push(`-- Add column ${quoteName(col.name, dialect)} (${col.type || 'TEXT'}) on ${quoteName(toTable.name, dialect)}`)
        }
        continue
      }
      const fromDef = normDefault(prev.default)
      const toDef = normDefault(col.default)
      if (normType(prev.type) !== normType(col.type) || prev.nullable !== col.nullable || fromDef !== toDef) {
        changedColumns.push({
          name: col.name,
          fromType: prev.type || '',
          toType: col.type || '',
          fromNullable: prev.nullable,
          toNullable: col.nullable,
          fromDefault: fromDef,
          toDefault: toDef,
        })
        if (dialect === 'sqlite') {
          tableSql.push(`-- SQLite requires table rebuild to alter ${quoteName(toTable.name, dialect)}.${quoteName(col.name, dialect)} (${prev.type} -> ${col.type})`)
        }
        else {
          try {
            tableSql.push(`${structureSql({
              kind: 'alter-column',
              table: ref,
              name: col.name,
              type: col.type || 'TEXT',
              nullable: col.nullable,
              defaultValue: col.default,
            }, dialect)};`)
          }
          catch {
            tableSql.push(`-- Alter column ${quoteName(toTable.name, dialect)}.${quoteName(col.name, dialect)} (${prev.type} -> ${col.type})`)
          }
        }
      }
    }

    for (const [cKey, col] of fromCols) {
      if (!toCols.has(cKey)) {
        removedColumns.push(col)
        tableSql.push(`${structureSql({ kind: 'drop-column', table: ref, name: col.name }, dialect)};`)
      }
    }

    const fromIdx = new Map((fromTable.indexes ?? []).filter(i => isUserIndex(i, dialect)).map(i => [i.name.toLowerCase(), i]))
    const toIdx = new Map((toTable.indexes ?? []).filter(i => isUserIndex(i, dialect)).map(i => [i.name.toLowerCase(), i]))
    const addedIndexes: CatalogIndex[] = []
    const removedIndexes: CatalogIndex[] = []

    for (const [iKey, idx] of toIdx) {
      if (!fromIdx.has(iKey)) {
        addedIndexes.push(idx)
        tableSql.push(`${structureSql({ kind: 'add-index', table: ref, name: idx.name, columns: idx.columns, unique: idx.unique }, dialect)};`)
      }
    }
    for (const [iKey, idx] of fromIdx) {
      if (!toIdx.has(iKey)) {
        removedIndexes.push(idx)
        tableSql.push(`${structureSql({ kind: 'drop-index', table: ref, name: idx.name }, dialect)};`)
      }
    }

    if (addedColumns.length || removedColumns.length || changedColumns.length || addedIndexes.length || removedIndexes.length) {
      changedTables.push({
        schema: toTable.schema,
        name: toTable.name,
        addedColumns,
        removedColumns,
        changedColumns,
        addedIndexes,
        removedIndexes,
      })
      sqlParts.push(...tableSql)
    }
  }

  return {
    addedTables,
    removedTables,
    changedTables,
    syncSql: sqlParts.join('\n\n'),
    summary: {
      addedTables: addedTables.length,
      removedTables: removedTables.length,
      changedTables: changedTables.length,
      identical: !addedTables.length && !removedTables.length && !changedTables.length,
    },
  }
}
