import type { ColumnMeta, StagedOperation } from '../../app/QueryBird/sql/changes'
import { describe, expect, test } from 'bun:test'
import { changeScript, changeSql, invertOperations, sqlLiteral } from '../../app/QueryBird/sql/changes'
import { structureSql, tableDdlSql } from '../../app/QueryBird/sql/structure'
import { diffCatalogs } from '../../app/QueryBird/sql/schema-diff'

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

  test('casts PostgreSQL json columns to text in optimistic-lock WHERE predicates', () => {
    const op: StagedOperation = {
      kind: 'update',
      table: { schema: 'public', name: 'events' },
      keyColumns: ['id'],
      columns: [
        { name: 'id', kind: 'number' },
        { name: 'payload', kind: 'json' },
      ],
      before: { id: '7', payload: '{"a":1}' },
      after: { payload: '{"a":2}' },
    }
    expect(changeSql(op, 'postgres')).toBe(
      `UPDATE "public"."events" SET "payload" = '{"a":2}' WHERE "id" = 7 AND "payload"::text = '{"a":1}'`,
    )
    const vitessPlan = changeScript([op], 'vitess')
    expect(vitessPlan.partialWarning).toMatch(/shards/)
    const ssPlan = changeScript([op], 'singlestore')
    expect(ssPlan.partialWarning).toMatch(/shards/)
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
    expect(structureSql({ kind: 'drop-index', table: ref, name: 'idx_orders_status' }, 'vitess'))
      .toBe('ALTER TABLE `orders` DROP INDEX `idx_orders_status`')
    expect(structureSql({ kind: 'add-column', table: ref, name: 'created_at', type: 'timestamp', defaultValue: 'CURRENT_TIMESTAMP' }, 'postgres'))
      .toBe('ALTER TABLE "orders" ADD COLUMN "created_at" timestamp DEFAULT CURRENT_TIMESTAMP')
    expect(structureSql({ kind: 'alter-column', table: ref, name: 'status', type: 'varchar(64)', nullable: false, defaultValue: 'draft' }, 'postgres'))
      .toBe(`ALTER TABLE "orders" ALTER COLUMN "status" TYPE varchar(64), ALTER COLUMN "status" SET NOT NULL, ALTER COLUMN "status" SET DEFAULT 'draft'`)
    expect(structureSql({ kind: 'alter-column', table: ref, name: 'status', type: 'varchar(64)', nullable: false }, 'mysql'))
      .toBe('ALTER TABLE `orders` MODIFY COLUMN `status` varchar(64) NOT NULL')
    expect(structureSql({ kind: 'add-foreign-key', table: ref, name: 'fk_orders_user', column: 'user_id', targetTable: { schema: null, name: 'users' }, targetColumn: 'id', onDelete: 'CASCADE' }, 'postgres'))
      .toBe('ALTER TABLE "orders" ADD CONSTRAINT "fk_orders_user" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE')
    expect(structureSql({ kind: 'truncate-table', table: ref }, 'sqlite')).toBe('DELETE FROM "orders"')
    expect(structureSql({ kind: 'truncate-table', table: ref }, 'postgres')).toBe('TRUNCATE TABLE "orders"')
    expect(structureSql({ kind: 'rename-table', table: ref, to: 'sales_orders' }, 'postgres')).toBe('ALTER TABLE "orders" RENAME TO "sales_orders"')
    expect(structureSql({ kind: 'rename-table', table: { schema: 'shop', name: 'orders' }, to: 'sales_orders' }, 'mysql')).toBe('RENAME TABLE `shop`.`orders` TO `shop`.`sales_orders`')
    expect(structureSql({ kind: 'drop-table', table: ref }, 'mysql')).toBe('DROP TABLE `orders`')
    expect(() => structureSql({ kind: 'add-column', table: ref, name: 'x', type: 'text; DROP TABLE orders' }, 'sqlite'))
      .toThrow('not valid')

    const createPg = structureSql({
      kind: 'create-table',
      table: { schema: 'public', name: 'invoices' },
      columns: [
        { name: 'id', type: 'BIGINT', primaryKey: true, autoIncrement: true, nullable: false },
        { name: 'total', type: 'INTEGER', nullable: false, defaultValue: '0' },
      ],
    }, 'postgres')
    expect(createPg).toBe('CREATE TABLE "public"."invoices" (\n  "id" BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,\n  "total" INTEGER NOT NULL DEFAULT 0\n)')

    const ddl = tableDdlSql({
      schema: 'public',
      name: 'orders',
      kind: 'table',
      rows: null,
      bytes: null,
      comment: null,
      rowid: null,
      primaryKey: ['id'],
      columns: [
        { name: 'id', type: 'integer', nullable: false, default: null, primaryKey: true, generated: false, autoIncrement: true, options: null, comment: null },
        { name: 'customer_id', type: 'integer', nullable: false, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
        { name: 'code', type: 'text', nullable: true, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
      ],
      indexes: [
        { name: 'PRIMARY', columns: ['id'], unique: true, partial: false, primary: true },
        { name: 'sqlite_autoindex_orders_1', columns: ['code'], unique: true, partial: false, primary: false },
        { name: 'idx_orders_customer', columns: ['customer_id'], unique: false, partial: false, primary: false },
      ],
      foreignKeys: [{ name: 'fk_orders_customer', columns: ['customer_id'], schema: 'public', table: 'customers', references: ['id'], onUpdate: 'NO ACTION', onDelete: 'CASCADE' }],
    }, 'sqlite')
    expect(ddl).toContain('CREATE TABLE "public"."orders"')
    expect(ddl).toContain('UNIQUE ("code")')
    expect(ddl).toContain('FOREIGN KEY ("customer_id") REFERENCES "public"."customers" ("id") ON DELETE CASCADE')
    expect(ddl).toContain('CREATE INDEX "public"."idx_orders_customer" ON "orders" ("customer_id");')
    expect(ddl).not.toContain('sqlite_autoindex_')
    expect(ddl).not.toContain('"PRIMARY"')

    // SQLite schema-qualified CREATE INDEX puts the schema on the index name, not ON schema.table
    expect(structureSql({ kind: 'add-index', table: { schema: 'main', name: 'orders' }, name: 'idx_orders_status', columns: ['status'], unique: false }, 'sqlite'))
      .toBe('CREATE INDEX "main"."idx_orders_status" ON "orders" ("status")')

    // Reject empty table names and duplicate columns in create-table proposals
    expect(() => structureSql({ kind: 'create-table', table: { schema: null, name: '  ' }, columns: [{ name: 'id', type: 'INTEGER' }] }, 'sqlite')).toThrow('Table name')
    expect(() => structureSql({
      kind: 'create-table',
      table: { schema: null, name: 'dup_test' },
      columns: [{ name: 'id', type: 'INTEGER' }, { name: 'ID', type: 'TEXT' }],
    }, 'sqlite')).toThrow('Duplicate column name')
  })
})

describe('schema diff', () => {
  test('diffs added/removed tables, column changes, and index changes with dialect-safe sync SQL', () => {
    const col = (name: string, type: string, nullable = true, def: string | null = null) => ({
      name, type, nullable, default: def, primaryKey: name === 'id', generated: false, autoIncrement: name === 'id', options: null, comment: null,
    })
    const from = {
      dialect: 'postgres' as const,
      version: '16',
      schema: 'public',
      schemas: ['public'],
      routines: [],
      tables: [
        {
          schema: 'public', name: 'users', kind: 'table' as const, rows: null, bytes: null, comment: null, rowid: null, primaryKey: ['id'], foreignKeys: [],
          columns: [col('id', 'bigint', false), col('email', 'varchar(100)', false), col('legacy', 'text', true)],
          indexes: [{ name: 'idx_legacy', columns: ['legacy'], unique: false, partial: false, primary: false }],
        },
        {
          schema: 'public', name: 'old_logs', kind: 'table' as const, rows: null, bytes: null, comment: null, rowid: null, primaryKey: ['id'], foreignKeys: [],
          columns: [col('id', 'bigint', false)],
          indexes: [],
        },
      ],
    }
    const to = {
      dialect: 'postgres' as const,
      version: '16',
      schema: 'public',
      schemas: ['public'],
      routines: [],
      tables: [
        {
          schema: 'public', name: 'users', kind: 'table' as const, rows: null, bytes: null, comment: null, rowid: null, primaryKey: ['id'], foreignKeys: [],
          columns: [col('id', 'bigint', false), col('email', 'varchar(255)', false), col('role', 'varchar(32)', false, 'member')],
          indexes: [{ name: 'idx_users_email', columns: ['email'], unique: true, partial: false, primary: false }],
        },
        {
          schema: 'public', name: 'sessions', kind: 'table' as const, rows: null, bytes: null, comment: null, rowid: null, primaryKey: ['id'], foreignKeys: [],
          columns: [col('id', 'bigint', false), col('token', 'text', false)],
          indexes: [],
        },
      ],
    }

    const diff = diffCatalogs(from, to, 'postgres')
    expect(diff.summary).toEqual({ addedTables: 1, removedTables: 1, changedTables: 1, identical: false })
    expect(diff.addedTables.map(t => t.name)).toEqual(['sessions'])
    expect(diff.removedTables.map(t => t.name)).toEqual(['old_logs'])
    expect(diff.changedTables[0]?.addedColumns.map(c => c.name)).toEqual(['role'])
    expect(diff.changedTables[0]?.removedColumns.map(c => c.name)).toEqual(['legacy'])
    expect(diff.changedTables[0]?.changedColumns[0]?.name).toBe('email')
    expect(diff.syncSql).toContain('CREATE TABLE "public"."sessions"')
    expect(diff.syncSql).toContain('DROP TABLE "old_logs";')
    expect(diff.syncSql).toContain('ALTER TABLE "users" ADD COLUMN "role" varchar(32) NOT NULL DEFAULT \'member\';')
    expect(diff.syncSql).toContain('ALTER TABLE "users" ALTER COLUMN "email" TYPE varchar(255), ALTER COLUMN "email" SET NOT NULL, ALTER COLUMN "email" DROP DEFAULT;')
    expect(diff.syncSql).toContain('ALTER TABLE "users" DROP COLUMN "legacy";')
    expect(diff.syncSql).toContain('CREATE UNIQUE INDEX "idx_users_email" ON "users" ("email");')
    expect(diff.syncSql).toContain('DROP INDEX "idx_legacy";')

    const same = diffCatalogs(to, to, 'postgres')
    expect(same.summary.identical).toBe(true)
    expect(same.syncSql).toBe('')
  })
})
