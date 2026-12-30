import type { ExportFormat } from '../../app/QueryBird/engines/protocol'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportTo } from '../../app/QueryBird/engines/export'
import { testPool } from '../engine'

const folder = mkdtempSync(join(tmpdir(), 'querybird-export-'))
const pool = testPool()
const save = (sql: string, format: ExportFormat, name = `out.${format}`): Promise<{ rows: number, bytes: number }> =>
  pool.request('db', 'export', 'export', { lane: 'export', sql, ordered: false, format, path: join(folder, name), table: { schema: null, name: 'people' } })
const read = (name: string): Promise<string> => Bun.file(join(folder, name)).text()

beforeAll(async () => {
  const database = new Database(join(folder, 'db.sqlite'))
  database.run('CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT, score REAL, active BOOLEAN, extra JSON, photo BLOB)')
  database.run(`INSERT INTO people VALUES (9007199254740993, 'O''Neil, "Bo"', 1.5, 1, '{"a":[1]}', x'00ff'), (2, NULL, NULL, 0, 'not json', NULL), (3, '', 2.0, NULL, NULL, NULL)`)
  database.close()
  await pool.open('db', { engine: 'sqlite', file: join(folder, 'db.sqlite'), tls: 'off', readonly: true })
})
afterAll(() => {
  pool.closeAll()
  rmSync(folder, { recursive: true, force: true })
})

test('CSV tells empty text from no value', async () => {
  expect(await save('SELECT * FROM people', 'csv')).toEqual({ rows: 3, bytes: expect.any(Number) })
  expect(await read('out.csv')).toBe('id,name,score,active,extra,photo\r\n2,,,0,not json,\r\n3,"",2.0,,,\r\n9007199254740993,"O\'Neil, ""Bo""",1.5,1,"{""a"":[1]}",00ff\r\n')
})

test('JSON keeps every digit and both columns of one name', async () => {
  await save('SELECT *, name AS id FROM people WHERE id > 5', 'json')
  const text = await read('out.json')
  expect(text).toContain('"id": 9007199254740993')
  expect(JSON.parse(text)).toMatchObject([{ name: 'O\'Neil, "Bo"', score: 1.5, active: true, extra: { a: [1] }, photo: '00ff', id_2: 'O\'Neil, "Bo"' }])
  await save('SELECT * FROM people WHERE 0', 'json')
  expect(JSON.parse(await read('out.json'))).toEqual([])
})

test('SQL can be run again to get the same rows back', async () => {
  await save('SELECT * FROM people', 'sql')
  const copy = new Database(':memory:', { safeIntegers: true })
  copy.run('CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT, score REAL, active BOOLEAN, extra JSON, photo BLOB)')
  copy.run(await read('out.sql'))
  const original = new Database(join(folder, 'db.sqlite'), { readonly: true, safeIntegers: true })
  expect(copy.query('SELECT * FROM people').values()).toEqual(original.query('SELECT * FROM people').values())
})

test('a large result goes to the file without gathering in memory, whole', async () => {
  const sql = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000) SELECT i, i AS i FROM n'
  expect((await save(sql, 'csv', 'large.csv')).rows).toBe(200000)
  expect((await read('large.csv')).trimEnd().split('\r\n').at(-1)).toBe('200000,200000')
})

test('a failed or stopped export leaves the old file alone and nothing behind', async () => {
  await Bun.write(join(folder, 'kept.csv'), 'precious')
  await expect(save('SELECT nope FROM people', 'csv', 'kept.csv')).rejects.toThrow('no such column')
  await expect(save('DELETE FROM people', 'csv', 'kept.csv')).rejects.toThrow('Only a single query')
  expect(await read('kept.csv')).toBe('precious')
  expect(readdirSync(folder).filter(name => name.endsWith('.part'))).toEqual([])
})

test('an empty stream writes valid JSON and SQL inserts format booleans per dialect', async () => {
  await exportTo([], 'sqlite', { format: 'json', path: join(folder, 'empty.json') })
  expect(JSON.parse(await read('empty.json'))).toEqual([])

  const part = { columns: [{ name: 'active', type: 'boolean', kind: 'boolean' as const }], rows: [['true'], ['false']], affected: null }
  await exportTo([part], 'postgres', { format: 'sql', path: join(folder, 'pg.sql'), table: { schema: null, name: 'flags' } })
  expect(await read('pg.sql')).toBe('INSERT INTO "flags" ("active") VALUES (TRUE);\nINSERT INTO "flags" ("active") VALUES (FALSE);\n')
  await exportTo([part], 'mysql', { format: 'sql', path: join(folder, 'my.sql'), table: { schema: null, name: 'flags' } })
  expect(await read('my.sql')).toBe('INSERT INTO `flags` (`active`) VALUES (1);\nINSERT INTO `flags` (`active`) VALUES (0);\n')
})
