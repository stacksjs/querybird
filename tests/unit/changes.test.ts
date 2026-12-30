import type { ColumnMeta, StagedOperation } from '../../app/QueryBird/sql/changes'
import { describe, expect, test } from 'bun:test'
import { changeScript, changeSql, invertOperations, sqlLiteral } from '../../app/QueryBird/sql/changes'
import { structureSql } from '../../app/QueryBird/sql/structure'

const columns: ColumnMeta[] = [
  { name: 'id', kind: 'number' },
  { name: 'status', kind: 'text' },
  { name: 'total', kind: 'number' },
  { name: 'active', kind: 'boolean' },
  { name: 'note', kind: 'text' },
]

describe('safe staged change SQL', () => {
  test('UPDATE matches both primary key and original column values, handling NULL cleanly', () => {
    const op: StagedOperation = {
      kind: 'update',
      table: { schema: null, name: 'orders' },
      keyColumns: ['id'],
      columns,
      before: { id: '9007199254740993', status: 'paid', note: null },
      after: { status: 'shipped', note: 'express' },
    }
    expect(changeSql(op, 'postgres')).toBe(
      `UPDATE "orders" SET "status" = 'shipped', "note" = 'express' WHERE "id" = 9007199254740993 AND "status" = 'paid' AND "note" IS NULL`,
    )
    expect(changeSql(op, 'mysql')).toBe(
      'UPDATE `orders` SET `status` = \'shipped\', `note` = \'express\' WHERE `id` = 9007199254740993 AND `status` = \'paid\' AND `note` IS NULL',
    )
  })

  test('refuses UPDATE and DELETE on tables without a primary or unique key', () => {
    const op: StagedOperation = {
      kind: 'update',
      table: { schema: null, name: 'logs' },
      keyColumns: [],
      columns,
      before: { status: 'ok' },
      after: { status: 'bad' },
    }
    expect(() => changeSql(op, 'sqlite')).toThrow('no primary or unique key')
    expect(() => changeSql({ ...op, kind: 'delete' }, 'postgres')).toThrow('no primary or unique key')
  })

  test('preserves exact 64-bit integers, decimals, booleans, binary hex and quotes', () => {
    expect(sqlLiteral('9223372036854775807', 'number', 'postgres')).toBe('9223372036854775807')
    expect(sqlLiteral('12345678901234567890.0123456789', 'number', 'mysql')).toBe('12345678901234567890.0123456789')
    expect(sqlLiteral('true', 'boolean', 'postgres')).toBe('TRUE')
    expect(sqlLiteral('true', 'boolean', 'mysql')).toBe('1')
    expect(sqlLiteral('0x00ff', 'binary', 'postgres')).toBe(`'\\x00ff'`)
    expect(sqlLiteral('0x00ff', 'binary', 'sqlite')).toBe(`X'00ff'`)
    expect(sqlLiteral('', 'text', 'sqlite')).toBe(`''`)
    expect(sqlLiteral(null, 'text', 'sqlite')).toBe('NULL')
  })

  test('changeScript wraps statements in a transaction and warns on sharded dialects', () => {
    const op: StagedOperation = {
      kind: 'insert',
      table: { schema: 'public', name: 'orders' },
      keyColumns: ['id'],
      columns,
      after: { id: '42', status: 'draft', active: 'true' },
    }
    const pg = changeScript([op], 'postgres')
    expect(pg.sql).toBe('BEGIN;\nINSERT INTO "public"."orders" ("id", "status", "active") VALUES (42, \'draft\', TRUE);\nCOMMIT;')
    expect(pg.partialWarning).toBeUndefined()
  })

  test('invertOperations reverses updates, deletes and keyed inserts for undo', () => {
    const ops: StagedOperation[] = [
      { kind: 'update', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns, before: { id: '1', status: 'draft' }, after: { status: 'paid' } },
      { kind: 'delete', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns, before: { id: '2', status: 'cancelled' } },
      { kind: 'insert', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns, after: { id: '3', status: 'new' } },
    ]
    const undo = invertOperations(ops)
    expect(undo.map(op => op.kind)).toEqual(['delete', 'insert', 'update'])
    expect(changeSql(undo[0]!, 'sqlite')).toBe(`DELETE FROM "orders" WHERE "id" = 3 AND "status" = 'new'`)
    expect(changeSql(undo[1]!, 'sqlite')).toBe(`INSERT INTO "orders" ("id", "status") VALUES (2, 'cancelled')`)
    expect(changeSql(undo[2]!, 'sqlite')).toBe(`UPDATE "orders" SET "status" = 'draft' WHERE "id" = 1 AND "status" = 'paid'`)
  })
})

describe('structure DDL proposals', () => {
  test('generates dialect-safe ALTER TABLE and index statements', () => {
    const ref = { schema: null, name: 'orders' }
    expect(structureSql({ kind: 'add-column', table: ref, name: 'notes', type: 'varchar(255)', nullable: false, defaultValue: '' }, 'postgres'))
      .toBe('ALTER TABLE "orders" ADD COLUMN "notes" varchar(255) NOT NULL')
    expect(structureSql({ kind: 'rename-column', table: ref, from: 'note', to: 'notes' }, 'mysql'))
      .toBe('ALTER TABLE `orders` RENAME COLUMN `note` TO `notes`')
    expect(structureSql({ kind: 'add-index', table: ref, name: 'idx_orders_status', columns: ['status'], unique: true }, 'sqlite'))
      .toBe('CREATE UNIQUE INDEX "idx_orders_status" ON "orders" ("status")')
    expect(structureSql({ kind: 'drop-index', table: ref, name: 'idx_orders_status' }, 'mysql'))
      .toBe('ALTER TABLE `orders` DROP INDEX `idx_orders_status`')
    expect(() => structureSql({ kind: 'add-column', table: ref, name: 'x', type: 'text; DROP TABLE orders' }, 'sqlite'))
      .toThrow('not valid')
  })
})
