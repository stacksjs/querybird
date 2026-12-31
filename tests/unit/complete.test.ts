import type { Catalog, CatalogTable } from 'bun-query-builder/inspect'
import { describe, expect, test } from 'bun:test'
import { complete } from '../../app/QueryBird/sql/complete'

const table = (name: string, columns: string[], foreignKeys: [string, string][] = [], schema = 'public', kind: CatalogTable['kind'] = 'table'): CatalogTable => ({
  schema, name, kind, rows: null, bytes: null, comment: null, primaryKey: ['id'], indexes: [], rowid: null,
  columns: columns.map(column => ({ name: column, type: 'text', nullable: true, default: null, primaryKey: column === 'id', generated: false, autoIncrement: false, options: null, comment: null })),
  foreignKeys: foreignKeys.map(([column, parent]) => ({ name: '', columns: [column], schema, table: parent, references: ['id'], onUpdate: '', onDelete: '' })),
})
const catalog: Catalog = {
  dialect: 'postgres', version: '19', schema: 'public', schemas: ['public', 'audit'], routines: [],
  tables: [table('customers', ['id', 'name', 'createdAt']), table('orders', ['id', 'customer_id', 'total'], [['customer_id', 'customers']]), table('order', ['id']), table('events', ['id', 'what'], [], 'audit'), table('recent', ['id'], [], 'public', 'view')],
}
/** The suggestions at the `|`, best first. */
function at(marked: string, dialect: 'postgres' | 'mysql' | 'sqlite' = 'postgres'): string[] {
  const offset = marked.indexOf('|')
  const found = complete(marked.replace('|', ''), offset, catalog, dialect)
  return found ? found.items.toSorted((a, b) => (b.boost ?? 0) - (a.boost ?? 0)).map(item => item.insert ?? item.label) : []
}

describe('completion', () => {
  test('tables after FROM, quoted where they must be, other schemas by their full name', () => {
    expect(at('SELECT * FROM |').slice(0, 5)).toEqual(['customers', 'orders', '"order"', 'recent', 'audit.events'])
    expect(at('SELECT * FROM customers, |')).toContain('orders')
    expect(at('SELECT * FROM audit.|')).toEqual(['events'])
    expect(at('update |')).toContain('customers')
  })

  test('columns of the tables in the statement, also when they come later', () => {
    expect(at('SELECT | FROM customers').slice(0, 3)).toEqual(['id', 'name', '"createdAt"'])
    expect(at('SELECT * FROM customers c WHERE c.|')).toEqual(['id', 'name', '"createdAt"', '*'])
    expect(at('SELECT * FROM customers WHERE na|')).toContain('name')
    expect(at('INSERT INTO orders (|')).toContain('customer_id')
    expect(at('SELECT orders.|')).toEqual(['id', 'customer_id', 'total', '*'])
    expect(at('SELECT nothing.|')).toEqual([])
    expect(at('UPDATE orders SET |').slice(0, 3)).toEqual(['id', 'customer_id', 'total'])
  })

  test('a name two tables share says which one is meant', () => {
    const items = at('SELECT | FROM customers c JOIN orders o ON true')
    expect(items).toContain('c.id')
    expect(items).toContain('o.id')
    expect(items).toContain('total')
    expect(items).not.toContain('id')
  })

  test('joins along foreign keys, both ways', () => {
    expect(at('SELECT * FROM orders o JOIN |')[0]).toBe('customers ON o.customer_id = customers.id')
    expect(at('SELECT * FROM customers JOIN |')[0]).toBe('orders ON orders.customer_id = customers.id')
    expect(at('SELECT * FROM orders o JOIN customers c ON |')[0]).toBe('o.customer_id = c.id')
  })

  test('queries the statement names itself', () => {
    expect(at('WITH big AS (SELECT id, total * 2 AS twice FROM orders) SELECT * FROM |')).toContain('big')
    expect(at('WITH big AS (SELECT id, total * 2 AS twice FROM orders) SELECT big.| FROM big')).toEqual(['id', 'twice', '*'])
    expect(at('SELECT x.| FROM (SELECT name FROM customers) x')).toEqual(['name', '*'])
  })

  test('only the statement the caret is in counts', () => {
    expect(at('SELECT * FROM customers; SELECT | FROM orders')).not.toContain('name')
  })

  test('nothing inside text, comments and numbers', () => {
    for (const marked of [`SELECT 'na|me' FROM customers`, '-- na|', 'SELECT /* na| */ 1', 'SELECT 1|'])
      expect([marked, at(marked)]).toEqual([marked, []])
  })

  test('the word being typed is what gets replaced', () => {
    expect(complete('SELECT na FROM customers', 9, catalog, 'postgres')?.from).toBe(7)
    expect(complete('SELECT ', 7, null, 'mysql')?.items.map(item => item.label)).toContain('FROM')
  })

  test('joins along Stacks model relations even when the schema has no SQL foreign keys', () => {
    const noFkCatalog: Catalog = {
      dialect: 'mysql', version: '8.4', schema: 'shop', schemas: ['shop'], routines: [],
      tables: [table('customers', ['id', 'name'], [], 'shop'), table('invoices', ['id', 'customer_id', 'total'], [], 'shop')],
    }
    const models = [
      { table: 'invoices', primaryKey: 'id', relationships: [{ kind: 'belongsTo', target: 'Customer', targetTable: 'customers', foreignKey: 'customer_id' }] },
      { table: 'customers', primaryKey: 'id', relationships: [{ kind: 'hasMany', target: 'Invoice', targetTable: 'invoices', foreignKey: 'customer_id' }] },
    ]
    const joinSql = 'SELECT * FROM invoices i JOIN '
    const found = complete(joinSql, joinSql.length, noFkCatalog, 'mysql', models)
    const top = found?.items.toSorted((a, b) => (b.boost ?? 0) - (a.boost ?? 0))[0]
    expect(top?.insert).toBe('customers ON i.customer_id = customers.id')
    expect(top?.detail).toBe('model relation')

    const onSql = 'SELECT * FROM customers c JOIN invoices i ON '
    const onFound = complete(onSql, onSql.length, noFkCatalog, 'mysql', models)
    expect(onFound?.items.find(item => item.detail === 'model relation')?.label).toBe('i.customer_id = c.id')
  })

  test('offers dialect-aware SQL snippets at the start of a statement', () => {
    const pg = complete('ups', 3, catalog, 'postgres')
    const pgUpsert = pg?.items.find(item => item.label === 'upsert')
    expect(pgUpsert?.insert).toContain('ON CONFLICT')
    expect(pg?.items.find(item => item.label === 'idx')?.insert).toContain('CONCURRENTLY')

    const my = complete('ups', 3, catalog, 'mysql')
    expect(my?.items.find(item => item.label === 'upsert')?.insert).toContain('ON DUPLICATE KEY UPDATE')
    expect(my?.items.find(item => item.label === 'cte')?.insert).toContain('WITH summary AS')
  })
})
