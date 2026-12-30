import type { Catalog } from '../../app/QueryBird/engines/types'
import { describe, expect, test } from 'bun:test'
import { answer, stream } from '../../app/QueryBird/answer'
import { structureHash } from '../../app/QueryBird/catalog'
import { EngineFailure } from '../../app/QueryBird/engines/errors'
import { browseSql } from '../../app/QueryBird/sql/browse'
import { selectSql } from '../../app/QueryBird/sql/select'

describe('agent responses', () => {
  test('wraps results with the chosen status and maps EngineFailure codes', async () => {
    const ok = await answer(() => ({ saved: true }), 201)
    expect([ok.status, await ok.json()]).toEqual([201, { saved: true }])

    const missing = await answer(() => { throw new EngineFailure({ message: 'Gone.', code: 'NOT_FOUND' }) })
    expect([missing.status, await missing.json()]).toEqual([404, { error: { message: 'Gone.', code: 'NOT_FOUND' } }])

    const bad = await answer(() => { throw new EngineFailure({ message: 'Bad filter.', code: 'BAD_FILTER' }) })
    expect([bad.status, await bad.json()]).toEqual([422, { error: { message: 'Bad filter.', code: 'BAD_FILTER' } }])

    await expect(answer(() => { throw new Error('boom') })).rejects.toThrow('boom')
  })

  test('streams NDJSON lines and reports errors cleanly', async () => {
    const res = stream(async (send) => {
      send({ t: 'statement', index: 0 })
      throw new EngineFailure({ message: 'stopped', code: 'CANCELLED', cancelled: true })
    }, () => {})
    const lines = (await res.text()).trim().split('\n').map(line => JSON.parse(line))
    expect(lines).toEqual([
      { t: 'statement', index: 0 },
      { t: 'error', message: 'stopped', code: 'CANCELLED', cancelled: true, ms: 0 },
      { t: 'end', transaction: false },
    ])
  })
})

test('catalog structure hash ignores row count and size churn', () => {
  const base = { dialect: 'sqlite', schema: 'main', schemas: ['main'], routines: [], tables: [{ schema: 'main', name: 'orders', kind: 'table', rows: 10, bytes: 1024, columns: [{ name: 'id', type: 'int', nullable: false }], primaryKey: ['id'], indexes: [], foreignKeys: [], rowid: null }] } as unknown as Catalog
  const grown = { ...base, tables: [{ ...base.tables[0]!, rows: 9999, bytes: 8_000_000 }] } as unknown as Catalog
  const altered = { ...base, tables: [{ ...base.tables[0]!, columns: [...base.tables[0]!.columns, { name: 'total', type: 'int', nullable: true }] }] } as unknown as Catalog
  expect(structureHash(grown)).toBe(structureHash(base))
  expect(structureHash(altered)).not.toBe(structureHash(base))
})

test('browseSql refuses injected statements in a custom WHERE clause', () => {
  expect(browseSql(d => selectSql({ table: { schema: null, name: 'orders' }, where: 'id > 10' }, d), 'sqlite')).toContain('id > 10')
  expect(() => browseSql(d => selectSql({ table: { schema: null, name: 'orders' }, where: '1 = 1); DROP TABLE orders; --' }, d), 'sqlite')).toThrow('The filter is not a single condition.')
})
