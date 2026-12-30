import type { ConnectionTarget } from '../../app/QueryBird/engines/types'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BROWSE } from '../../app/QueryBird/engines/protocol'
import { collect, testPool } from '../engine'

const folder = mkdtempSync(join(tmpdir(), 'querybird-'))
const file = join(folder, 'shop.sqlite')
const target = (changes: Partial<ConnectionTarget> = {}): ConnectionTarget => ({ engine: 'sqlite', file, tls: 'off', readonly: false, ...changes })
const pool = testPool()
const ENDLESS = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT max(i) FROM n'

beforeAll(async () => {
  const database = new Database(file)
  database.run('CREATE TABLE orders (id INTEGER PRIMARY KEY, big INTEGER, price REAL, paid BOOLEAN, note TEXT, file BLOB)')
  database.run(`INSERT INTO orders VALUES (1, 9223372036854775807, 2.0, 1, 'é😀 ' || char(10) || '<b>hi</b>', x'00ff10'), (2, NULL, 0.1, 0, '', NULL)`)
  database.close()
  await pool.open('shop', target())
  await pool.open('locked', target({ readonly: true }))
})
afterAll(() => {
  pool.closeAll()
  rmSync(folder, { recursive: true, force: true })
})

describe('SQLite in a process of its own', () => {
  test('values arrive exactly as stored', async () => {
    const { rows, events } = await collect(pool, 'shop', 'SELECT *, id AS id FROM orders')
    expect(rows).toEqual([
      ['1', '9223372036854775807', '2.0', '1', 'é😀 \n<b>hi</b>', { bytes: 3, hex: '00ff10', ref: expect.any(String) }, '1'],
      ['2', null, '0.1', '0', '', null, '2'],
    ])
    expect(events.find(event => event.t === 'columns')).toMatchObject({ columns: [{ name: 'id', type: 'integer', kind: 'number' }, { kind: 'number' }, { kind: 'number' }, { kind: 'boolean' }, { kind: 'text' }, { kind: 'binary' }, { name: 'id' }] })
    const { ref } = rows[0]![5] as { ref: string }
    expect(await pool.request('shop', 'tab', 'value', { ref })).toEqual({ base64: 'AP8Q' })
  })

  test('a long value is shortened, and the whole of it can be fetched', async () => {
    const { rows } = await collect(pool, 'shop', `SELECT '😀' || replace(hex(zeroblob(3000)), '00', 'é')`)
    const cell = rows[0]![0] as { text: string, length: number, ref: string }
    expect([cell.text.length, cell.length]).toEqual([2000, 3002])
    expect(await pool.request('shop', 'tab', 'value', { ref: cell.ref })).toEqual({ text: `😀${'é'.repeat(3000)}` })
    expect(await pool.request('shop', 'tab', 'value', { ref: '99999' })).toBeNull()
  })

  test('says when there is more than was asked for, and leaves a LIMIT of your own alone', async () => {
    const numbers = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) SELECT i FROM n -- all'
    const some = await collect(pool, 'shop', numbers, 'tab', 700)
    expect(some.rows).toHaveLength(700)
    expect(some.events.filter(event => event.t === 'rows')).toHaveLength(3)
    expect(some.events.find(event => event.t === 'done')).toMatchObject({ rows: 700, more: true, affected: null })
    expect((await collect(pool, 'shop', 'SELECT 1 UNION SELECT 2 LIMIT 5', 'tab', 1)).rows).toHaveLength(2)
  })

  test('runs a script in order and stops at the first mistake, pointing at it', async () => {
    const { events, rows, error } = await collect(pool, 'shop', `CREATE TEMP TABLE x (a); INSERT INTO x VALUES (1), (2); SELECT 'é😀', nope FROM x; SELECT 'never'`)
    expect(events.filter(event => event.t === 'done').map(event => event.affected)).toEqual([0, 2])
    expect(rows).toEqual([])
    expect(error).toMatchObject({ message: 'no such column: nope', offset: 14 })
    expect(events.at(-1)).toEqual({ t: 'end', transaction: false })
  })

  test('says when a transaction was left open', async () => {
    const left = async (sql: string): Promise<unknown> => (await collect(pool, 'shop', sql, 'transaction')).events.at(-1)
    expect(await left('BEGIN; SAVEPOINT a; ROLLBACK TO a')).toEqual({ t: 'end', transaction: true })
    expect(await left('SELECT 1')).toEqual({ t: 'end', transaction: true })
    expect(await left('ROLLBACK')).toEqual({ t: 'end', transaction: false })
    await pool.closeLane('shop', 'transaction')
  })

  test('stops an endless query, and browsing goes on meanwhile', async () => {
    const endless = collect(pool, 'shop', ENDLESS, 'slow').catch(error => error)
    await Bun.sleep(150)
    expect((await collect(pool, 'shop', 'SELECT count(*) FROM orders', BROWSE)).rows).toEqual([['2']])
    const started = performance.now()
    await pool.cancel('shop', 'slow')
    expect((await endless).detail).toMatchObject({ cancelled: true, message: 'Stopped.' })
    expect(performance.now() - started).toBeLessThan(500)
    expect((await collect(pool, 'shop', 'SELECT 5', 'slow')).rows).toEqual([['5']])
  })

  test('a read-only connection refuses, and so does the database behind it', async () => {
    await expect(collect(pool, 'locked', 'DELETE FROM orders')).rejects.toThrow('read-only')
    await expect(collect(pool, 'locked', 'PRAGMA query_only = OFF')).rejects.toThrow('read-only')
    // Past the check of the text, straight to SQLite.
    const { openSqlite } = await import('../../app/QueryBird/engines/sqlite')
    const locked = openSqlite(target({ readonly: true }))
    expect((await locked.session()).query('DELETE FROM orders')).rejects.toThrow('readonly')
    await locked.close()
    expect((await collect(pool, 'locked', 'SELECT count(*) FROM orders')).rows).toEqual([['2']])
  })

  test('reads the catalog', async () => {
    const catalog = await pool.request('shop', BROWSE, 'catalog', {})
    expect(catalog.tables.map(table => [table.name, table.primaryKey])).toEqual([['orders', ['id']]])
  })

  test('explains what is wrong with a file, and never creates one', async () => {
    const missing = join(folder, 'typo.sqlite')
    await expect(pool.test(target({ file: missing }))).rejects.toThrow('There is no file at')
    expect(await Bun.file(missing).exists()).toBe(false)
    writeFileSync(join(folder, 'notes.txt'), 'just some text that is long enough to be read as a header'.repeat(20))
    await expect(pool.test(target({ file: join(folder, 'notes.txt') }))).rejects.toThrow('not a SQLite database')
    await expect(pool.test(target({ file: folder }))).rejects.toThrow('is a folder')
  })

  test('closing a connection ends what it was doing', async () => {
    await pool.open('brief', target())
    const endless = collect(pool, 'brief', ENDLESS).catch(error => error)
    await Bun.sleep(100)
    pool.close('brief')
    expect((await endless).detail.code).toBe('CLOSED')
    await expect(collect(pool, 'brief', 'SELECT 1')).rejects.toThrow('not open')
  })

  test('tunes read performance pragmas and prewarms a spare worker for query tabs', async () => {
    const { rows: cacheRows } = await collect(pool, 'shop', 'PRAGMA cache_size', BROWSE)
    expect(Number(cacheRows[0]![0])).toBe(-16000)
    const { rows: tempRows } = await collect(pool, 'shop', 'PRAGMA temp_store', BROWSE)
    expect(Number(tempRows[0]![0])).toBe(2)

    // Allow the background spare worker to warm, then verify a fresh query tab runs cleanly on it.
    await Bun.sleep(60)
    const { rows: warmRows } = await collect(pool, 'shop', 'SELECT 42 AS answer', 'warm-tab')
    expect(warmRows).toEqual([['42']])
    await pool.closeLane('shop', 'warm-tab')
  })
})
