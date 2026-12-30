import type { SupportedDialect } from 'bun-query-builder/inspect'
import type { TableRef } from './select'
import { isMysqlLike } from 'bun-query-builder'
import { EngineFailure } from '../engines/errors'
import { quoteName, quoteTable, quoteValue } from './select'

export type StructureProposal =
  | { kind: 'add-column', table: TableRef, name: string, type: string, nullable?: boolean, defaultValue?: string | null }
  | { kind: 'alter-column', table: TableRef, name: string, type: string, nullable?: boolean, defaultValue?: string | null }
  | { kind: 'drop-column', table: TableRef, name: string }
  | { kind: 'rename-column', table: TableRef, from: string, to: string }
  | { kind: 'add-index', table: TableRef, name: string, columns: string[], unique?: boolean }
  | { kind: 'drop-index', table: TableRef, name: string }
  | { kind: 'add-foreign-key', table: TableRef, name: string, column: string, targetTable: TableRef, targetColumn: string, onDelete?: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION' }
  | { kind: 'drop-foreign-key', table: TableRef, name: string }
  | { kind: 'truncate-table', table: TableRef }
  | { kind: 'drop-table', table: TableRef }

const SAFE_TYPE = /^[a-z][a-z0-9\s(),._[\]-]{0,80}$/i
const SQL_DEFAULT_KEYWORDS = /^(?:CURRENT_TIMESTAMP(?:\(\d*\))?|CURRENT_DATE|CURRENT_TIME(?:\(\d*\))?|NOW\(\)|UTC_TIMESTAMP(?:\(\d*\))?|TRUE|FALSE|NULL|GEN_RANDOM_UUID\(\)|UUID\(\))$/i
const FK_ACTIONS = new Set(['CASCADE', 'SET NULL', 'RESTRICT', 'NO ACTION'])

function assertIdentifier(name: string, label: string): string {
  const clean = name.trim()
  if (!clean)
    throw new EngineFailure({ message: `${label} cannot be empty.`, code: 'INVALID_IDENTIFIER' })
  return clean
}

function assertType(type: string): string {
  const clean = type.trim()
  if (!clean || !SAFE_TYPE.test(clean) || /;|--|\*\/|\/\*/.test(clean))
    throw new EngineFailure({ message: `Column type "${type}" is not valid.`, code: 'INVALID_TYPE' })
  return clean
}

function formatDefault(raw: string, dialect: SupportedDialect): string {
  const trimmed = raw.trim()
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed))
    return trimmed
  if (SQL_DEFAULT_KEYWORDS.test(trimmed))
    return trimmed.toUpperCase()
  return quoteValue(trimmed, dialect)
}

/** Generates reviewable DDL SQL for a structure edit. Never runs automatically. */
export function structureSql(proposal: StructureProposal, dialect: SupportedDialect): string {
  const table = quoteTable(proposal.table, dialect)
  const mysqlLike = isMysqlLike(dialect)

  switch (proposal.kind) {
    case 'add-column': {
      const col = quoteName(assertIdentifier(proposal.name, 'Column name'), dialect)
      const type = assertType(proposal.type)
      const parts = [`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`]
      if (proposal.nullable === false)
        parts.push('NOT NULL')
      if (proposal.defaultValue !== undefined && proposal.defaultValue !== null && proposal.defaultValue !== '')
        parts.push(`DEFAULT ${formatDefault(proposal.defaultValue, dialect)}`)
      return parts.join(' ')
    }
    case 'alter-column': {
      const col = quoteName(assertIdentifier(proposal.name, 'Column name'), dialect)
      const type = assertType(proposal.type)
      if (dialect === 'sqlite')
        throw new EngineFailure({ message: 'SQLite does not support ALTER COLUMN in place. Create a migration or rebuild the table instead.', code: 'DDL_UNSUPPORTED' })
      if (dialect === 'postgres') {
        const clauses = [`ALTER COLUMN ${col} TYPE ${type}`]
        if (proposal.nullable === false)
          clauses.push(`ALTER COLUMN ${col} SET NOT NULL`)
        else if (proposal.nullable === true)
          clauses.push(`ALTER COLUMN ${col} DROP NOT NULL`)
        if (proposal.defaultValue !== undefined) {
          if (proposal.defaultValue === null || proposal.defaultValue === '')
            clauses.push(`ALTER COLUMN ${col} DROP DEFAULT`)
          else
            clauses.push(`ALTER COLUMN ${col} SET DEFAULT ${formatDefault(proposal.defaultValue, dialect)}`)
        }
        return `ALTER TABLE ${table} ${clauses.join(', ')}`
      }
      const parts = [`ALTER TABLE ${table} MODIFY COLUMN ${col} ${type}`]
      parts.push(proposal.nullable === false ? 'NOT NULL' : 'NULL')
      if (proposal.defaultValue !== undefined && proposal.defaultValue !== null && proposal.defaultValue !== '')
        parts.push(`DEFAULT ${formatDefault(proposal.defaultValue, dialect)}`)
      return parts.join(' ')
    }
    case 'drop-column':
      return `ALTER TABLE ${table} DROP COLUMN ${quoteName(assertIdentifier(proposal.name, 'Column name'), dialect)}`
    case 'rename-column':
      return `ALTER TABLE ${table} RENAME COLUMN ${quoteName(assertIdentifier(proposal.from, 'Original column'), dialect)} TO ${quoteName(assertIdentifier(proposal.to, 'New column'), dialect)}`
    case 'add-index': {
      const name = quoteName(assertIdentifier(proposal.name, 'Index name'), dialect)
      const cols = proposal.columns.map(col => quoteName(assertIdentifier(col, 'Index column'), dialect))
      if (!cols.length)
        throw new EngineFailure({ message: 'Choose at least one column for the index.', code: 'EMPTY_INDEX' })
      return `CREATE ${proposal.unique ? 'UNIQUE ' : ''}INDEX ${name} ON ${table} (${cols.join(', ')})`
    }
    case 'drop-index': {
      const name = quoteName(assertIdentifier(proposal.name, 'Index name'), dialect)
      if (mysqlLike)
        return `ALTER TABLE ${table} DROP INDEX ${name}`
      return proposal.table.schema ? `DROP INDEX ${quoteName(proposal.table.schema, dialect)}.${name}` : `DROP INDEX ${name}`
    }
    case 'add-foreign-key': {
      if (dialect === 'sqlite' || dialect === 'singlestore')
        throw new EngineFailure({ message: `${dialect === 'sqlite' ? 'SQLite' : 'SingleStore'} does not support ALTER TABLE ADD FOREIGN KEY.`, code: 'DDL_UNSUPPORTED' })
      const name = quoteName(assertIdentifier(proposal.name, 'Constraint name'), dialect)
      const col = quoteName(assertIdentifier(proposal.column, 'Column name'), dialect)
      const targetTable = quoteTable(proposal.targetTable, dialect)
      const targetCol = quoteName(assertIdentifier(proposal.targetColumn, 'Referenced column'), dialect)
      const onDelete = proposal.onDelete && FK_ACTIONS.has(proposal.onDelete) ? ` ON DELETE ${proposal.onDelete}` : ''
      return `ALTER TABLE ${table} ADD CONSTRAINT ${name} FOREIGN KEY (${col}) REFERENCES ${targetTable} (${targetCol})${onDelete}`
    }
    case 'drop-foreign-key': {
      const name = quoteName(assertIdentifier(proposal.name, 'Constraint name'), dialect)
      return mysqlLike
        ? `ALTER TABLE ${table} DROP FOREIGN KEY ${name}`
        : `ALTER TABLE ${table} DROP CONSTRAINT ${name}`
    }
    case 'truncate-table':
      return dialect === 'sqlite' ? `DELETE FROM ${table}` : `TRUNCATE TABLE ${table}`
    case 'drop-table':
      return `DROP TABLE ${table}`
  }
}
