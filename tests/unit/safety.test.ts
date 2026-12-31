import type { ColumnMeta, StagedOperation } from '../../app/QueryBird/sql/changes'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backupDatabase, restoreDatabase } from '../../app/QueryBird/engines/backup'
import { runSqliteMaintenance } from '../../app/QueryBird/engines/sqlite-maintenance'
import { ensureSampleDatabase } from '../../app/QueryBird/sample-db'
import { parseCsv, previewImportFile, readImportFile } from '../../app/QueryBird/engines/import'
import { BROWSE } from '../../app/QueryBird/engines/protocol'
import { invertOperations } from '../../app/QueryBird/sql/changes'
import { collect, testPool } from '../engine'

const folder = mkdtempSync(join(tmpdir(), 'querybird-safety-'))
const dbPath = join(folder, 'shop.sqlite')
const pool = testPool()

const columns: ColumnMeta[] = [
  { name: 'id', kind: 'number' },
  { name: 'status', kind: 'text' },
  { name: 'total', kind: 'number' },
  { name: 'note', kind: 'text' },
]

beforeAll(async () => {
  const db = new Database(dbPath)
  db.run('CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT NOT NULL, total INTEGER NOT NULL, note TEXT)')
  db.run('CREATE TABLE keyless (msg TEXT)')
  db.run(`INSERT INTO orders VALUES (9007199254740993, 'paid', 12000, NULL), (2, 'draft', 8000, 'urgent')`)
  db.run(`INSERT INTO keyless VALUES ('hello')`)
  db.close()
  await pool.open('rw', { engine: 'sqlite', file: dbPath, tls: 'off', readonly: false })
  await pool.open('ro', { engine: 'sqlite', file: dbPath, tls: 'off', readonly: true })
})

afterAll(() => {
  pool.closeAll()
  rmSync(folder, { recursive: true, force: true })
})

describe('Section 9 safety guarantees in the engine', () => {
  test('applies inserts, updates and deletes atomically and supports full undo', async () => {
    const ops: StagedOperation[] = [
      { kind: 'update', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns, before: { id: '9007199254740993', status: 'paid', total: '12000', note: null }, after: { status: 'shipped', note: 'left at door' } },
      { kind: 'insert', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns, after: { id: '3', status: 'new', total: '500', note: '' } },
    ]
    const applied = await pool.request('rw', 'edit', 'applyChanges', { lane: 'edit', operations: ops })
    expect(applied.applied).toBe(2)

    const after = await collect(pool, 'rw', 'SELECT id, status, note FROM orders ORDER BY id')
    expect(after.rows).toEqual([
      ['2', 'draft', 'urgent'],
      ['3', 'new', ''],
      ['9007199254740993', 'shipped', 'left at door'],
    ])

    // Undo restores exact original state including NULL vs empty string and 64-bit integer key.
    const undo = invertOperations(ops)
    const undone = await pool.request('rw', 'edit', 'applyChanges', { lane: 'edit', operations: undo })
    expect(undone.applied).toBe(2)

    const restored = await collect(pool, 'rw', 'SELECT id, status, note FROM orders ORDER BY id')
    expect(restored.rows).toEqual([
      ['2', 'draft', 'urgent'],
      ['9007199254740993', 'paid', null],
    ])
  })

  test('rolls back the entire batch when any row was modified concurrently (affected !== 1)', async () => {
    const ops: StagedOperation[] = [
      // First op is valid
      { kind: 'update', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns, before: { id: '2', status: 'draft', total: '8000', note: 'urgent' }, after: { status: 'paid' } },
      // Second op has stale original status ('wrong' instead of 'paid')
      { kind: 'update', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns, before: { id: '9007199254740993', status: 'wrong', total: '12000', note: null }, after: { status: 'cancelled' } },
    ]
    let caught: any
    try {
      await pool.request('rw', 'edit', 'applyChanges', { lane: 'edit', operations: ops })
    }
    catch (error) {
      caught = error
    }
    expect(caught?.detail?.code).toBe('CONFLICT')
    expect(caught?.detail?.operationIndex).toBe(1)

    // First op MUST have been rolled back!
    const check = await collect(pool, 'rw', 'SELECT status FROM orders WHERE id = 2')
    expect(check.rows).toEqual([['draft']])
  })

  test('refuses applyChanges and importRows on read-only connections', async () => {
    const op: StagedOperation = {
      kind: 'update', table: { schema: null, name: 'orders' }, keyColumns: ['id'], columns,
      before: { id: '2', status: 'draft', total: '8000', note: 'urgent' }, after: { status: 'paid' },
    }
    await expect(pool.request('ro', 'edit', 'applyChanges', { lane: 'edit', operations: [op] })).rejects.toThrow('read-only')
    await expect(pool.request('ro', 'import', 'importRows', { lane: 'import', table: { schema: null, name: 'orders' }, columns, rows: [{ id: '9', status: 'x', total: '1', note: null }] })).rejects.toThrow('read-only')
  })

  test('refuses edits on a table without a primary or unique key', async () => {
    const op: StagedOperation = {
      kind: 'delete', table: { schema: null, name: 'keyless' }, keyColumns: [], columns: [{ name: 'msg', kind: 'text' }],
      before: { msg: 'hello' },
    }
    await expect(pool.request('rw', 'edit', 'applyChanges', { lane: 'edit', operations: [op] })).rejects.toThrow('no primary or unique key')
  })

  test('explains a SQLite query cleanly without mutating data', async () => {
    const plan = await pool.request('rw', BROWSE, 'explain', { lane: BROWSE, sql: 'SELECT * FROM orders WHERE id = 2' })
    expect(plan.format).toBe('table')
    expect(plan.rows!.length).toBeGreaterThan(0)
  })

  test('parses and imports CSV and JSON files transactionally', async () => {
    expect(parseCsv('a,b\r\n"hello, ""world""",\r\n1,2\r\n')).toEqual([['a', 'b'], ['hello, "world"', ''], ['1', '2']])

    const csvPath = join(folder, 'more.csv')
    await Bun.write(csvPath, 'id,status,total,note\n100,pending,4500,\n101,paid,9900,"O\'Neil"\n')
    const preview = await previewImportFile(csvPath, 'csv')
    expect([preview.columns, preview.totalRows, preview.sample[0]!.note]).toEqual([['id', 'status', 'total', 'note'], 2, null])

    const { rows } = await readImportFile(csvPath, 'csv')
    const imported = await pool.request('rw', 'import', 'importRows', { lane: 'import', table: { schema: null, name: 'orders' }, columns, rows })
    expect(imported.inserted).toBe(2)

    const jsonPath = join(folder, 'more.json')
    await Bun.write(jsonPath, JSON.stringify([{ id: 102, status: 'draft', total: 100, note: 'from json' }]))
    const jsonData = await readImportFile(jsonPath, 'json')
    const importedJson = await pool.request('rw', 'import', 'importRows', { lane: 'import', table: { schema: null, name: 'orders' }, columns, rows: jsonData.rows })
    expect(importedJson.inserted).toBe(1)

    const verify = await collect(pool, 'rw', 'SELECT id, status, note FROM orders WHERE id BETWEEN 100 AND 199 ORDER BY id')
    expect(verify.rows).toEqual([
      ['100', 'pending', null],
      ['101', 'paid', 'O\'Neil'],
      ['102', 'draft', 'from json'],
    ])

    // NDJSON / JSON Lines support (multi-line AND single-line) and fast SIMD preview on large (>256 KB) CSV files
    const ndjsonPath = join(folder, 'stream.ndjson')
    await Bun.write(ndjsonPath, '{"id":103,"status":"paid","total":50,"note":"line 1"}\n{"id":104,"status":"draft","total":75,"note":"line 2"}\n')
    const ndjsonData = await readImportFile(ndjsonPath, 'json')
    expect(ndjsonData.rows.length).toBe(2)
    expect(ndjsonData.rows[1]!.note).toBe('line 2')

    const singleNdjsonPath = join(folder, 'single.ndjson')
    await Bun.write(singleNdjsonPath, '{"id":105,"status":"paid","total":10,"note":"solo"}\n')
    const singleNdjson = await readImportFile(singleNdjsonPath, 'json')
    expect(singleNdjson.rows).toEqual([{ id: '105', status: 'paid', total: '10', note: 'solo' }])

    const largeCsvPath = join(folder, 'large.csv')
    const line = '1,paid,1000,some reasonably long sample note text for padding\n'
    await Bun.write(largeCsvPath, `id,status,total,note\n${line.repeat(6000)}`)
    const largePreview = await previewImportFile(largeCsvPath, 'csv')
    expect(largePreview.columns).toEqual(['id', 'status', 'total', 'note'])
    expect(largePreview.sample.length).toBe(20)
    expect(largePreview.totalRows).toBe(6000)

    // Large CSV without a trailing newline must not undercount by 1
    const noTrailingNlCsv = join(folder, 'large-no-nl.csv')
    const bareLine = '1,paid,1000,some reasonably long sample note text for padding'
    await Bun.write(noTrailingNlCsv, `id,status,total,note\n${Array.from({ length: 5000 }, () => bareLine).join('\n')}`)
    const noNlPreview = await previewImportFile(noTrailingNlCsv, 'csv')
    expect(noNlPreview.totalRows).toBe(5000)
  })

  test('backs up a SQLite database via VACUUM INTO or SQL dump and enforces path safety on restore', async () => {
    const backupPath = join(folder, 'shop-backup.sqlite')
    const res = await backupDatabase({ engine: 'sqlite', file: dbPath, tls: 'off', readonly: true }, backupPath)
    expect(res.format).toBe('sqlite')
    expect(res.bytes).toBeGreaterThan(0)

    // Verify backup is an independent readable SQLite database with the same rows.
    const verifyDb = new Database(backupPath, { readonly: true })
    const count = (verifyDb.query('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n
    verifyDb.close()
    expect(count).toBeGreaterThanOrEqual(2)

    // SQL dump backup (.sql) writes executable multi-statement SQL and restores cleanly into a fresh SQLite file.
    const sqlDumpPath = join(folder, 'shop-backup.sql')
    const dumpRes = await backupDatabase({ engine: 'sqlite', file: dbPath, tls: 'off', readonly: true }, sqlDumpPath)
    expect(dumpRes.format).toBe('sql')
    expect(dumpRes.bytes).toBeGreaterThan(0)
    const dumpText = await Bun.file(sqlDumpPath).text()
    expect(dumpText).toContain('BEGIN TRANSACTION;')
    expect(dumpText).toContain('CREATE TABLE orders')

    const sqlRestoreTarget = join(folder, 'sql-restore.sqlite')
    new Database(sqlRestoreTarget).close()
    const sqlRestored = await restoreDatabase({ engine: 'sqlite', file: sqlRestoreTarget, tls: 'off', readonly: false }, sqlDumpPath)
    expect(sqlRestored.format).toBe('sql')
    const verifySqlDb = new Database(sqlRestoreTarget, { readonly: true })
    const restoredCount = (verifySqlDb.query('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n
    verifySqlDb.close()
    expect(restoredCount).toBe(count)

    // Path safety: refuse symlink pointing to the active database and refuse directory targets.
    const linkPath = join(folder, 'active-link.sqlite')
    symlinkSync(dbPath, linkPath)
    await expect(backupDatabase({ engine: 'sqlite', file: dbPath, tls: 'off', readonly: true }, linkPath)).rejects.toThrow('different file path')
    const dirTarget = join(folder, 'backup-folder')
    mkdirSync(dirTarget)
    await expect(backupDatabase({ engine: 'sqlite', file: dbPath, tls: 'off', readonly: true }, dirTarget)).rejects.toThrow('not a folder')

    // Refuse restoring onto a read-only connection, from an invalid non-SQLite file, or from a binary SQLite file misnamed .sql.
    await expect(restoreDatabase({ engine: 'sqlite', file: dbPath, tls: 'off', readonly: true }, backupPath)).rejects.toThrow('read-only')
    const fakeBackup = join(folder, 'not-a-db.sqlite')
    await Bun.write(fakeBackup, 'not sqlite bytes at all')
    const targetCopy = join(folder, 'restore-target.sqlite')
    await Bun.write(targetCopy, Bun.file(backupPath))
    await expect(restoreDatabase({ engine: 'sqlite', file: targetCopy, tls: 'off', readonly: false }, fakeBackup)).rejects.toThrow('not a valid SQLite 3')
    const misnamedSql = join(folder, 'binary-as.sql')
    await Bun.write(misnamedSql, Bun.file(backupPath))
    await expect(restoreDatabase({ engine: 'sqlite', file: targetCopy, tls: 'off', readonly: false }, misnamedSql)).rejects.toThrow('binary SQLite database')

    // Restore from valid snapshot succeeds cleanly.
    const restored = await restoreDatabase({ engine: 'sqlite', file: targetCopy, tls: 'off', readonly: false }, backupPath)
    expect(restored.format).toBe('sqlite')
  })

  test('SQLite maintenance inspects stats, runs integrity/analyze/checkpoint/vacuum, and refuses writes when read-only', () => {
    const status = runSqliteMaintenance(dbPath, 'status', true)
    expect(status.fileBytes).toBeGreaterThan(0)
    expect(status.pageSize).toBeGreaterThan(0)
    expect(status.pageCount).toBeGreaterThan(0)
    expect(status.sqliteVersion.length).toBeGreaterThan(0)

    const integrity = runSqliteMaintenance(dbPath, 'integrity', true)
    expect(integrity.integrity).toBe('ok')

    expect(() => runSqliteMaintenance(dbPath, 'vacuum', true)).toThrow('read-only')
    expect(() => runSqliteMaintenance(dbPath, 'analyze', true)).toThrow('read-only')
    expect(() => runSqliteMaintenance(dbPath, 'checkpoint', true)).toThrow('read-only')

    const analyzed = runSqliteMaintenance(dbPath, 'analyze', false)
    expect(analyzed.op).toBe('analyze')
    const vacuumed = runSqliteMaintenance(dbPath, 'vacuum', false)
    expect(vacuumed.op).toBe('vacuum')
    expect(vacuumed.wastedBytes).toBe(0)
  })

  test('ensureSampleDatabase builds a valid relational SQLite storefront with FKs and soft-deleted rows', () => {
    const samplePath = join(folder, 'sample-storefront.sqlite')
    expect(ensureSampleDatabase(samplePath)).toBe(samplePath)
    // Idempotent second call
    expect(ensureSampleDatabase(samplePath)).toBe(samplePath)

    const sampleDb = new Database(samplePath, { readonly: true })
    try {
      const counts = {
        customers: (sampleDb.query('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n,
        products: (sampleDb.query('SELECT COUNT(*) AS n FROM products').get() as { n: number }).n,
        orders: (sampleDb.query('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n,
        softDeleted: (sampleDb.query('SELECT COUNT(*) AS n FROM orders WHERE deleted_at IS NOT NULL').get() as { n: number }).n,
        items: (sampleDb.query('SELECT COUNT(*) AS n FROM order_items').get() as { n: number }).n,
      }
      expect(counts.customers).toBeGreaterThanOrEqual(8)
      expect(counts.products).toBeGreaterThanOrEqual(8)
      expect(counts.orders).toBeGreaterThanOrEqual(10)
      expect(counts.softDeleted).toBeGreaterThanOrEqual(2)
      expect(counts.items).toBeGreaterThanOrEqual(15)
    }
    finally {
      sampleDb.close()
    }
  })
})
