import type { SupportedDialect } from 'bun-query-builder/inspect'
import type { TableRef } from './select'
import { EngineFailure } from '../engines/errors'
import { quoteName, quoteTable, quoteValue } from './select'

export type StructureProposal =
  | { kind: 'add-column', table: TableRef, name: string, type: string, nullable?: boolean, defaultValue?: string | null }
  | { kind: 'drop-column', table: TableRef, name: string }
  | { kind: 'rename-column', table: TableRef, from: string, to: string }
  | { kind: 'add-index', table: TableRef, name: string, columns: string[], unique?: boolean }
  | { kind: 'drop-index', table: TableRef, name: string }

const SAFE_TYPE = /^[a-z][a-z0-9\s(),._[\]-]{0,80}$/i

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

/** Generates reviewable DDL SQL for a structure edit. Never runs automatically. */
export function structureSql(proposal: StructureProposal, dialect: SupportedDialect): string {
  const table = quoteTable(proposal.table, dialect)
  switch (proposal.kind) {
    case 'add-column': {
      const col = quoteName(assertIdentifier(proposal.name, 'Column name'), dialect)
      const type = assertType(proposal.type)
      const parts = [`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`]
      if (proposal.nullable === false)
        parts.push('NOT NULL')
      if (proposal.defaultValue !== undefined && proposal.defaultValue !== null && proposal.defaultValue !== '')
        parts.push(`DEFAULT ${/^[+-]?\d+(?:\.\d+)?$/.test(proposal.defaultValue) ? proposal.defaultValue : quoteValue(proposal.defaultValue, dialect)}`)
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
      if (dialect === 'mysql')
        return `ALTER TABLE ${table} DROP INDEX ${name}`
      return proposal.table.schema ? `DROP INDEX ${quoteName(proposal.table.schema, dialect)}.${name}` : `DROP INDEX ${name}`
    }
  }
}
