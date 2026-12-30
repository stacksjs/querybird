import type { ConnectionTarget } from '../../app/QueryBird/engines/types'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { parseConnectionUrl } from '../../app/QueryBird/connection-url'
import { BROWSE } from '../../app/QueryBird/engines/protocol'
import type { ColumnMeta, StagedOperation } from '../../app/QueryBird/sql/changes'
import { invertOperations } from '../../app/QueryBird/sql/changes'
import { countSql, pageSql } from '../../app/QueryBird/sql/select'
import { collect, testPool } from '../engine'

/**
 * Against real servers, named by QUERYBIRD_TEST_POSTGRES and
 * QUERYBIRD_TEST_MYSQL. Never point these at a database you care about.
 */
const servers = [
  { name: 'PostgreSQL', url: process.env.QUERYBIRD_TEST_POSTGRES },
  { name: 'MySQL', url: process.env.QUERYBIRD_TEST_MYSQL },
]

for (const { name, url } of servers) {
  describe.skipIf(!url)(name, () => {
    const postgres = name === 'PostgreSQL'
    const pool = testPool()
    const folder = mkdtempSync(join(tmpdir(), 'querybird-live-'))
    const fields = parseConnectionUrl(url ?? '')
    const target = { ...fields, tls: 'prefer', readonly: false } as unknown as ConnectionTarget
    const sleep = postgres ? 'SELECT pg_sleep(30)' : 'SELECT COUNT(*) FROM information_schema.columns a, information_schema.columns b, information_schema.columns c'

    beforeAll(async () => {
      await pool.open('db', target)
      const made = await collect(pool, 'db', postgres
        ? `DROP TABLE IF EXISTS qb_types; CREATE TABLE qb_types (id bigint PRIMARY KEY, price numeric(30,10), at timestamptz, day date, ok boolean, data jsonb, bin bytea, note text);
           INSERT INTO qb_types VALUES (9223372036854775807, 12345678901234567890.0123456789, '2024-01-02 03:04:05.123456+00', '0044-03-15 BC', true, '{"n": 9007199254740993}', '\\x00ff', 'é😀 <b>hi</b>'), (1, NULL, 'infinity', NULL, NULL, NULL, NULL, '');
           DROP TABLE IF EXISTS qb_many; CREATE TABLE qb_many (id int PRIMARY KEY, g int); INSERT INTO qb_many SELECT i, i % 7 FROM generate_series(1, 25000) i`
        : `DROP TABLE IF EXISTS qb_types; CREATE TABLE qb_types (id bigint unsigned PRIMARY KEY, price decimal(30,10), at datetime(6), day date, ok boolean, data json, bin varbinary(10), note text) CHARACTER SET utf8mb4;
           INSERT INTO qb_types VALUES (18446744073709551615, 12345678901234567890.0123456789, '2024-01-02 03:04:05.123456', '1000-01-01', true, '{"n": 9007199254740993}', x'00ff', 'é😀 <b>hi</b>'), (1, NULL, NULL, NULL, NULL, NULL, NULL, '');
           DROP TABLE IF EXISTS qb_many; CREATE TABLE qb_many (id int PRIMARY KEY, g int); INSERT INTO qb_many SELECT a.n * 625 + b.n * 25 + c.n + 1, c.n % 7 FROM (SELECT ROW_NUMBER() OVER () - 1 n FROM information_schema.columns LIMIT 40) a, (SELECT ROW_NUMBER() OVER () - 1 n FROM information_schema.columns LIMIT 25) b, (SELECT ROW_NUMBER() OVER () - 1 n FROM information_schema.columns LIMIT 25) c`)
      expect(made.error).toBeUndefined()
    })
    afterAll(async () => {
      await collect(pool, 'db', 'DROP TABLE IF EXISTS qb_types; DROP TABLE IF EXISTS qb_many').catch(() => {})
      pool.closeAll()
      rmSync(folder, { recursive: true, force: true })
    })

    test('values arrive exactly as stored', async () => {
      const { rows } = await collect(pool, 'db', 'SELECT * FROM qb_types ORDER BY id DESC')
      const [row, empty] = rows
      expect([row![0], row![1], row![5], row![6], row![7]]).toEqual([
        postgres ? '9223372036854775807' : '18446744073709551615', '12345678901234567890.0123456789', '{"n": 9007199254740993}', { bytes: 2, hex: '00ff', ref: expect.any(String) }, 'é😀 <b>hi</b>',
      ])
      expect(String(row![2])).toContain('.123456')
      expect([row![3], row![4]]).toEqual(postgres ? ['0044-03-15 BC', 'true'] : ['1000-01-01', '1'])
      expect([empty![1], empty![7]]).toEqual([null, ''])
    })

    test('pages follow each other without a gap, filtered and sorted', async () => {
      const { dialect } = pool.about('db')!
      const request = { table: { schema: null, name: 'qb_many' }, filters: [{ column: 'g', kind: 'number' as const, operator: '=' as const, value: '3' }], sorts: [{ column: 'g', direction: 'desc' as const }], key: ['id'], limit: 300 }
      const total = Number((await collect(pool, 'db', countSql(request, dialect), BROWSE)).rows[0]![0])
      const ids: string[] = []
      for (let offset = 0; offset < total; offset += 300)
        ids.push(...(await collect(pool, 'db', pageSql({ ...request, offset }, dialect), BROWSE)).rows.map(row => String(row[0])))
      expect(ids).toHaveLength(total)
      expect(new Set(ids).size).toBe(total)
      expect(ids.map(Number).toSorted((a, b) => a - b)).toEqual(ids.map(Number))
    })

    test('stops a query on the server, and the conversation goes on', async () => {
      const slow = collect(pool, 'db', sleep, 'slow')
      await Bun.sleep(400)
      expect((await collect(pool, 'db', 'SELECT 1', BROWSE)).rows).toEqual([['1']])
      await pool.cancel('db', 'slow')
      expect((await slow).error).toMatchObject({ cancelled: true, message: 'Stopped.' })
      const running = await collect(pool, 'db', postgres
        ? `SELECT count(*) FROM pg_stat_activity WHERE state = 'active' AND query LIKE '%pg_sleep(30)%' AND pid <> pg_backend_pid()`
        : `SELECT COUNT(*) FROM information_schema.processlist WHERE command = 'Query' AND info LIKE '%columns a%' AND id <> CONNECTION_ID()`)
      expect(running.rows).toEqual([['0']])
      expect((await collect(pool, 'db', 'SELECT 2', 'slow')).rows).toEqual([['2']])
    })

    test('a tab keeps its temporary table and transaction to itself', async () => {
      await collect(pool, 'db', 'CREATE TEMPORARY TABLE mine (a int); BEGIN; INSERT INTO mine VALUES (1)', 'one')
      expect((await collect(pool, 'db', 'SELECT * FROM mine', 'one')).rows).toEqual([['1']])
      expect((await collect(pool, 'db', 'SELECT * FROM mine', 'two')).error).toBeDefined()
      await pool.closeLane('db', 'one')
      expect((await collect(pool, 'db', 'SELECT * FROM mine', 'one')).error).toBeDefined()
    })

    test('the server itself refuses writes on a read-only connection', async () => {
      const { openEngine } = await import('../../app/QueryBird/engines/open')
      const locked = await openEngine({ ...target, readonly: true })
      const session = await locked.session()
      // Straight to the server, past QueryBird's own look at the text.
      for (const sql of ['DELETE FROM qb_many', 'CREATE TABLE qb_new (a int)', 'DROP TABLE qb_many', ...(postgres
        ? [`SELECT set_config('default_transaction_read_only', 'off', false)`, 'DELETE FROM qb_many', `WITH off AS MATERIALIZED (SELECT set_config('transaction_read_only', 'off', true)), gone AS (DELETE FROM qb_many RETURNING id) SELECT * FROM off, gone`]
        : ['SET SESSION TRANSACTION READ WRITE', 'DELETE FROM qb_many'])])
        await session.query(sql).then(() => {}, () => {})
      await locked.close()
      expect((await collect(pool, 'db', 'SELECT COUNT(*) FROM qb_many')).rows).toEqual([['25000']])
    })

    test('points at the mistake', async () => {
      const sql = `SELECT 'é😀',\n  nope FROM qb_many`
      expect((await collect(pool, 'db', sql)).error?.offset).toBe(sql.indexOf('nope'))
      expect((await collect(pool, 'db', 'SELECT 1 FROMM')).error).toBeUndefined()
      expect((await collect(pool, 'db', 'SELECT\n1 1')).error?.offset).toBe(9)
    })

    test('exports every row, and can be stopped', async () => {
      const path = join(folder, 'many.csv')
      const run = (sql: string): Promise<{ rows: number }> => pool.request('db', 'export', 'export', { lane: 'export', sql, ordered: true, format: 'csv', path })
      expect((await run('SELECT * FROM qb_many ORDER BY id')).rows).toBe(25000)
      const lines = (await Bun.file(path).text()).trimEnd().split('\r\n')
      expect([lines.length, lines[1]!.split(',')[0], lines.at(-1)!.split(',')[0]]).toEqual([25001, '1', '25000'])
      const endless = run('SELECT a.id FROM qb_many a, qb_many b ORDER BY a.id').catch(error => error)
      await Bun.sleep(300)
      await pool.cancel('db', 'export')
      expect((await endless).detail).toMatchObject({ cancelled: true })
      expect((await Bun.file(path).text()).length).toBeGreaterThan(100_000)
    })

    test('applies staged edits transactionally, rolls back on conflict, and undoes cleanly', async () => {
      const initial = String((await collect(pool, 'db', 'SELECT g FROM qb_many WHERE id = 1')).rows[0]![0])
      const cols: ColumnMeta[] = [{ name: 'id', kind: 'number' }, { name: 'g', kind: 'number' }]
      const ops: StagedOperation[] = [
        { kind: 'update', table: { schema: null, name: 'qb_many' }, keyColumns: ['id'], columns: cols, before: { id: '1', g: initial }, after: { g: '99' } },
        { kind: 'update', table: { schema: null, name: 'qb_many' }, keyColumns: ['id'], columns: cols, before: { id: '2', g: '999999' }, after: { g: '88' } },
      ]
      let conflict: any
      try {
        await pool.request('db', 'edit', 'applyChanges', { lane: 'edit', operations: ops })
      }
      catch (error) {
        conflict = error
      }
      expect(conflict?.detail?.code).toBe('CONFLICT')
      expect(conflict?.detail?.operationIndex).toBe(1)
      // Row 1 must have rolled back to its original value!
      expect((await collect(pool, 'db', 'SELECT g FROM qb_many WHERE id = 1')).rows).toEqual([[initial]])

      const good: StagedOperation[] = [ops[0]!]
      expect((await pool.request('db', 'edit', 'applyChanges', { lane: 'edit', operations: good })).applied).toBe(1)
      expect((await collect(pool, 'db', 'SELECT g FROM qb_many WHERE id = 1')).rows).toEqual([['99']])

      const undone = await pool.request('db', 'edit', 'applyChanges', { lane: 'edit', operations: invertOperations(good) })
      expect(undone.applied).toBe(1)
      expect((await collect(pool, 'db', 'SELECT g FROM qb_many WHERE id = 1')).rows).toEqual([[initial]])
    })

    test('explains queries and lists server processes and users', async () => {
      const plan = await pool.request('db', BROWSE, 'explain', { lane: BROWSE, sql: 'SELECT * FROM qb_many WHERE id = 1' })
      expect(plan.format).toBe('json')
      expect(plan.raw).toBeTruthy()
      const procs = await pool.request('db', BROWSE, 'processes', {})
      expect(procs.supported).toBe(true)
      const userList = await pool.request('db', BROWSE, 'users', {})
      expect(userList.supported).toBe(true)
      expect(userList.users.length).toBeGreaterThan(0)
    })

    test.each([
      ['a user it does not know', { username: 'nobody', password: 'wrong' }, /nobody/],
      ['a port nothing listens on', { port: 1 }, /Nothing answers at 127\.0\.0\.1:1\./],
      ['a database that is not there', { database: 'qb_missing' }, /qb_missing/],
    ])('says plainly why it cannot connect: %s', async (_, change, reason) => {
      await expect(pool.test({ ...target, ...change })).rejects.toThrow(reason)
    })
  })
}
