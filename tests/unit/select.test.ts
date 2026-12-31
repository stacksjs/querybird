import type { Filter } from '../../app/QueryBird/sql/select'
import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { buildTableSearchSql } from '../../app/QueryBird/sql/search'
import { editableTargetForQuery } from '../../app/QueryBird/sql/editable-query'
import { countSql, filterSql, pageSql, quoteName, quoteValue } from '../../app/QueryBird/sql/select'
import { extractVariables, substituteVariables, variableLabel } from '../../app/QueryBird/sql/variables'

const filter = (operator: Filter['operator'], value?: string, extra: Partial<Filter> = {}): Filter => ({ column: 'name', kind: 'text', operator, value, ...extra })

describe('the SQL behind a page of a table', () => {
  test('sorts by the key last, so pages never share or skip a row', () => {
    expect(pageSql({ table: { schema: 'main', name: 'orders' }, sorts: [{ column: 'total', direction: 'desc' }], key: ['id'], limit: 300, offset: 600 }, 'sqlite'))
      .toBe('SELECT * FROM "main"."orders"\nORDER BY "total" DESC, "id"\nLIMIT 300 OFFSET 600')
    expect(pageSql({ table: { schema: null, name: 'orders' }, sorts: [{ column: 'id', direction: 'desc' }], key: ['id'], limit: 5 }, 'mysql'))
      .toBe('SELECT * FROM `orders`\nORDER BY `id` DESC\nLIMIT 5')
  })

  test('uses keyset cursor predicates instead of OFFSET for single, composite, and mixed-direction sorts', () => {
    expect(pageSql({
      table: { schema: null, name: 'orders' },
      key: ['id'],
      cursor: { columns: [{ column: 'id', kind: 'number', direction: 'asc' }], values: ['500'] },
      limit: 300,
      offset: 300,
    }, 'sqlite')).toBe('SELECT * FROM "orders"\nWHERE "id" > 500\nORDER BY "id"\nLIMIT 300')

    expect(pageSql({
      table: { schema: null, name: 'orders' },
      sorts: [{ column: 'total', direction: 'desc' }],
      key: ['id'],
      cursor: {
        columns: [
          { column: 'total', kind: 'number', direction: 'desc' },
          { column: 'id', kind: 'number', direction: 'asc' },
        ],
        values: ['1000', '42'],
      },
      limit: 2,
    }, 'sqlite')).toBe('SELECT * FROM "orders"\nWHERE (("total" < 1000) OR ("total" = 1000 AND "id" > 42))\nORDER BY "total" DESC, "id"\nLIMIT 2')

    // Execute live keyset pagination against SQLite and verify exact row-for-row order with ties
    const db = new Database(':memory:')
    db.run('CREATE TABLE orders (id INTEGER PRIMARY KEY, total INTEGER NOT NULL)')
    for (const [id, total] of [[1, 100], [2, 200], [3, 200], [4, 100], [5, 50]])
      db.run('INSERT INTO orders VALUES (?, ?)', [id, total])
    const page1 = db.query(pageSql({ table: { schema: null, name: 'orders' }, sorts: [{ column: 'total', direction: 'desc' }], key: ['id'], limit: 2 }, 'sqlite')).values()
    expect(page1).toEqual([[2, 200], [3, 200]])
    const page2 = db.query(pageSql({
      table: { schema: null, name: 'orders' },
      sorts: [{ column: 'total', direction: 'desc' }],
      key: ['id'],
      cursor: {
        columns: [
          { column: 'total', kind: 'number', direction: 'desc' },
          { column: 'id', kind: 'number', direction: 'asc' },
        ],
        values: ['200', '3'],
      },
      limit: 2,
    }, 'sqlite')).values()
    expect(page2).toEqual([[1, 100], [4, 100]])
    db.close()
  })

  test('a condition of your own is kept apart from the filters and may end in a comment', () => {
    expect(countSql({ table: { schema: null, name: 't' }, filters: [filter('is null')], where: 'a = 1 OR b = 2 -- note' }, 'postgres'))
      .toBe('SELECT COUNT(*) AS "count" FROM "t"\nWHERE "name" IS NULL\n  AND (\na = 1 OR b = 2 -- note\n)')
  })

  test('names and values cannot break out of their quotes', () => {
    expect([quoteName('a"b', 'postgres'), quoteName('a`b', 'mysql')]).toEqual(['"a""b"', '`a``b`'])
    expect(quoteValue(`it's`, 'postgres')).toBe(`'it''s'`)
    expect(quoteValue(`\\' OR 1=1`, 'postgres')).toBe(`E'\\\\'' OR 1=1'`)
    // A backslash means different things to MySQL depending on its settings, so it is sent as bytes.
    expect(quoteValue(`\\' OR 1=1`, 'mysql')).toBe(`_utf8mb4 X'5c27204f5220313d31'`)
  })

  test('a large number keeps every digit, and text that is not a number is quoted', () => {
    expect(filterSql(filter('=', '9007199254740993', { kind: 'number' }), 'mysql')).toBe('`name` = 9007199254740993')
    expect(filterSql(filter('=', '1; DROP TABLE x', { kind: 'number' }), 'mysql')).toBe('`name` = \'1; DROP TABLE x\'')
    expect(filterSql(filter('=', '007'), 'mysql')).toBe('`name` = \'007\'')
    expect(filterSql(filter('in', '1, 2,,3', { kind: 'number' }), 'sqlite')).toBe('"name" IN (1, 2, 3)')
    expect(() => filterSql(filter('= 1 OR' as never, '1'), 'sqlite')).toThrow('Unknown filter')
  })

  test('finds what was typed, not what it could mean', () => {
    const database = new Database(':memory:')
    database.run('CREATE TABLE t (name TEXT, ok INTEGER)')
    for (const name of ['100% wool', '100 percent', 'a_b', 'axb', 'it\'s!', null])
      database.run('INSERT INTO t VALUES (?, 1)', [name])
    const find = (wanted: Filter): unknown[] => database.query(`SELECT name FROM t WHERE ${filterSql(wanted, 'sqlite')}`).values().flat()
    expect(find(filter('contains', '0%'))).toEqual(['100% wool'])
    expect(find(filter('contains', 'a_b'))).toEqual(['a_b'])
    expect(find(filter('ends with', '\'s!'))).toEqual(['it\'s!'])
    expect(find(filter('starts with', 'A'))).toEqual(['a_b', 'axb'])
    // A row with no value does not contain the text either.
    expect(find(filter('not contains', '1'))).toEqual(['a_b', 'axb', 'it\'s!', null])
    expect(find(filter('in', ' , '))).toEqual([])
    expect(find({ column: 'ok', kind: 'boolean', operator: '=', value: 'true' })).toHaveLength(6)
  })
})

describe('parameterized SQL variables', () => {
  test('extracts :name and {{name}} placeholders while ignoring strings, comments, and ::casts', () => {
    const sql = `
      -- ignore :comment_param and {{other}}
      SELECT id::text, ':not_a_var', "{{also_not}}"
      FROM orders
      WHERE user_id = :user_id
        AND status = {{status}}
        AND total >= :min_total
        AND owner_id = :user_id
    `
    expect(extractVariables(sql, 'postgres')).toEqual(['user_id', 'status', 'min_total'])
  })

  test('substitutes numbers, NULL, empty strings, and safely quoted strings', () => {
    const sql = `SELECT * FROM orders WHERE id = :id AND status = {{status}} AND note IS :note AND code = :code AND tag = :tag`
    expect(substituteVariables(sql, { id: '42', status: `O'Brien`, note: 'NULL', code: '007', tag: '' }, 'postgres'))
      .toBe(`SELECT * FROM orders WHERE id = 42 AND status = 'O''Brien' AND note IS NULL AND code = '007' AND tag = ''`)
    // Injection payload stays quoted as a literal string across dialects
    expect(substituteVariables('SELECT * FROM users WHERE name = :name', { name: `' OR 1=1 --` }, 'sqlite'))
      .toBe(`SELECT * FROM users WHERE name = ''' OR 1=1 --'`)
    expect(substituteVariables('SELECT * FROM users WHERE name = :name', { name: `\\'; DROP TABLE users; --` }, 'mysql'))
      .toContain('_utf8mb4 X\'')
  })

  test('supports positional ? and $1/$2 parameters without clashing with Postgres JSONB ?', () => {
    expect(extractVariables('SELECT * FROM orders WHERE customer_id = ? AND status = ? AND note = \'what?\'', 'sqlite'))
      .toEqual(['?1', '?2'])
    expect(substituteVariables('SELECT * FROM orders WHERE customer_id = ? AND status = ?', { '?1': '7', '?2': 'paid' }, 'sqlite'))
      .toBe(`SELECT * FROM orders WHERE customer_id = 7 AND status = 'paid'`)

    expect(extractVariables('SELECT * FROM orders WHERE customer_id = $1 AND status = $2 AND owner_id = $1 AND data ? \'key\'', 'postgres'))
      .toEqual(['$1', '$2'])
    expect(substituteVariables('SELECT * FROM orders WHERE customer_id = $1 AND status = $2 AND owner_id = $1', { '$1': '9007199254740993', '$2': 'NULL' }, 'postgres'))
      .toBe('SELECT * FROM orders WHERE customer_id = 9007199254740993 AND status = NULL AND owner_id = 9007199254740993')

    expect([variableLabel('status'), variableLabel('$1'), variableLabel('?1')]).toEqual([':status', '$1', '?1'])
  })
})

describe('global table search SQL', () => {
  test('excludes masked and binary columns and builds dialect-safe search predicates', () => {
    const plan = buildTableSearchSql({
      schema: 'public',
      name: 'users',
      kind: 'table',
      rows: null,
      bytes: null,
      comment: null,
      rowid: null,
      primaryKey: ['id'],
      indexes: [],
      foreignKeys: [],
      columns: [
        { name: 'id', type: 'bigint', nullable: false, default: null, primaryKey: true, generated: false, autoIncrement: true, options: null, comment: null },
        { name: 'email', type: 'varchar', nullable: false, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
        { name: 'password', type: 'varchar', nullable: false, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
        { name: 'avatar', type: 'bytea', nullable: true, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
      ],
    }, 'ada@example.com', 'postgres', new Set(['password']), 15)
    expect(plan?.columns).toEqual(['email'])
    expect(plan?.sql).toContain('"email"::text ILIKE \'%ada@example.com%\' ESCAPE \'!\'')
    expect(plan?.sql).not.toContain('password')
    expect(plan?.sql).not.toContain('avatar')
  })
})

describe('editable query target detection', () => {
  const catalog = {
    dialect: 'postgres' as const,
    version: '16',
    schema: 'public',
    schemas: ['public'],
    routines: [],
    tables: [{
      schema: 'public',
      name: 'users',
      kind: 'table' as const,
      rows: null,
      bytes: null,
      comment: null,
      rowid: null,
      primaryKey: ['id'],
      indexes: [],
      foreignKeys: [],
      columns: [
        { name: 'id', type: 'bigint', nullable: false, default: null, primaryKey: true, generated: false, autoIncrement: true, options: null, comment: null },
        { name: 'email', type: 'varchar', nullable: false, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
      ],
    }],
  }
  const cols = [
    { name: 'id', type: 'bigint', kind: 'number' as const },
    { name: 'email', type: 'varchar', kind: 'text' as const },
  ]

  test('allows single-table keyed SELECT results and rejects joins, aggregates, distinct, and missing PKs', () => {
    expect(editableTargetForQuery('SELECT id, email FROM users WHERE id = 1', cols, catalog, 'postgres'))
      .toEqual({ table: { schema: 'public', name: 'users' }, keyColumns: ['id'] })
    expect(editableTargetForQuery('SELECT id, email FROM users u JOIN orders o ON o.user_id = u.id', cols, catalog, 'postgres')).toBeNull()
    expect(editableTargetForQuery('SELECT DISTINCT id, email FROM users', cols, catalog, 'postgres')).toBeNull()
    expect(editableTargetForQuery('SELECT id, email FROM users GROUP BY id, email', cols, catalog, 'postgres')).toBeNull()
    expect(editableTargetForQuery('SELECT id, email FROM users, orders', cols, catalog, 'postgres')).toBeNull()
    expect(editableTargetForQuery('SELECT email FROM users', [{ name: 'email', type: 'varchar', kind: 'text' }], catalog, 'postgres')).toBeNull()
  })
})
