import type { CatalogTable } from 'bun-query-builder/inspect'
import type { Agent, StreamLine } from '../../resources/functions/agent-client'
import { describe, expect, test } from 'bun:test'
import { cellMeta, cellText, formatCsvRow, formatDisplayValue, formatMarkdownTable, gridColumns, sizeOf } from '../../resources/functions/cell-format'
import { parseExplainNodes } from '../../resources/functions/explain-plan'
import { QuerySession, statementAt } from '../../resources/functions/query-session'
import { summarizeCellRange } from '../../resources/functions/range-stats'
import { PAGE, TableSession } from '../../resources/functions/table-session'

const table = { schema: 'main', name: 'orders', primaryKey: ['id'], rowid: null, indexes: [], columns: [{ name: 'id', nullable: false }] } as unknown as CatalogTable
const page = (count: number, from = 0): StreamLine[] => [{ t: 'columns', columns: [{ name: 'id', type: 'int', kind: 'number' }] }, { t: 'rows', rows: Array.from({ length: count }, (_, index) => [String(from + index)]) }, { t: 'done', rows: count, affected: null, ms: 2, more: false }]

/** An agent that answers each stream from a list, when told to. */
function fakeAgent(answers: ((body: Record<string, unknown>) => StreamLine[] | Promise<StreamLine[]>)[], count: string | null = '999') {
  const asked: { path: string, body: Record<string, unknown> }[] = []
  const agent = {
    async stream(path: string, body: Record<string, unknown>, onLine: (line: StreamLine) => void, signal?: AbortSignal) {
      asked.push({ path, body })
      for (const line of await answers.shift()!(body)) {
        if (signal?.aborted)
          throw new Error('aborted')
        onLine(line)
      }
    },
    async post(path: string, body: Record<string, unknown>) {
      asked.push({ path, body })
      return { count }
    },
  } as unknown as Agent
  return { agent, asked }
}
const quiet = { onRows() {}, onMore() {}, onState() {} }

describe('a table being looked at', () => {
  test('loads page after page with keyset cursor and knows when it has them all', async () => {
    const { agent, asked } = fakeAgent([() => page(PAGE), () => page(12, PAGE)])
    const session = new TableSession(agent, 'c', table, { filters: [], sorts: [], where: '' }, quiet)
    await session.reload()
    expect([session.rows.length, session.complete, session.total]).toEqual([PAGE, false, 999])
    await session.more()
    await session.more()
    expect([session.rows.length, session.complete, session.total]).toEqual([PAGE + 12, true, PAGE + 12])
    expect(asked[0]!.body.offset).toBe(0)
    expect(asked[0]!.body.key).toEqual(['id'])
    expect(asked[2]!.body.offset).toBeUndefined()
    expect(asked[2]!.body.cursor).toEqual({
      columns: [{ column: 'id', kind: 'number', direction: 'asc' }],
      values: [String(PAGE - 1)],
    })
  })

  test('falls back to OFFSET pagination when sorting by a nullable column so NULL rows are never skipped', async () => {
    const nullableTable = {
      ...table,
      columns: [
        { name: 'id', nullable: false },
        { name: 'shipped_at', nullable: true },
      ],
    } as unknown as CatalogTable
    const pageWithDate = (count: number, from = 0): StreamLine[] => [
      { t: 'columns', columns: [{ name: 'id', type: 'int', kind: 'number' }, { name: 'shipped_at', type: 'datetime', kind: 'date' }] },
      { t: 'rows', rows: Array.from({ length: count }, (_, i) => [String(from + i), '2026-06-01 12:00:00']) },
      { t: 'done', rows: count, affected: null, ms: 2, more: false },
    ]
    const { agent, asked } = fakeAgent([() => pageWithDate(PAGE), () => pageWithDate(5, PAGE)])
    const session = new TableSession(agent, 'c', nullableTable, { filters: [], sorts: [{ column: 'shipped_at', direction: 'desc' }], where: '' }, quiet)
    await session.reload()
    await session.more()
    expect(asked[2]!.body.cursor).toBeUndefined()
    expect(asked[2]!.body.offset).toBe(PAGE)
  })

  test('falls back to OFFSET pagination when the table has no key', async () => {
    const keyless = { ...table, primaryKey: [] } as unknown as CatalogTable
    const { agent, asked } = fakeAgent([() => page(PAGE), () => page(5, PAGE)])
    const session = new TableSession(agent, 'c', keyless, { filters: [], sorts: [], where: '' }, quiet)
    await session.reload()
    await session.more()
    expect(asked[2]!.body.cursor).toBeUndefined()
    expect(asked[2]!.body.offset).toBe(PAGE)
  })

  test('an answer to an earlier question is dropped', async () => {
    const slow = Promise.withResolvers<StreamLine[]>()
    const { agent } = fakeAgent([() => slow.promise, () => page(2, 50)])
    const session = new TableSession(agent, 'c', table, { filters: [], sorts: [], where: '' }, quiet)
    const first = session.reload()
    await session.ask({ where: 'id > 1' })
    slow.resolve(page(5))
    await first
    expect([session.rows, session.problem, session.loading]).toEqual([[['50'], ['51']], '', false])
  })

  test('a failure is said and the rows stay', async () => {
    const { agent } = fakeAgent([() => page(3), () => [{ t: 'error', message: 'no such column: x', ms: 1 }]])
    const session = new TableSession(agent, 'c', table, { filters: [], sorts: [], where: '' }, quiet)
    await session.reload()
    await session.ask({ where: 'x' })
    expect([session.problem, session.rows.length]).toEqual(['no such column: x', 3])
  })

  test('without a primary key a unique column that is always filled will do', () => {
    const keyOf = (extra: object) => new TableSession({} as Agent, 'c', { ...table, primaryKey: [], ...extra } as CatalogTable, { filters: [], sorts: [], where: '' }, quiet).key
    const unique = { unique: true, partial: false }
    expect(keyOf({ indexes: [{ ...unique, columns: ['email'] }, { ...unique, columns: ['id'] }] })).toEqual(['id'])
    expect(keyOf({ indexes: [{ ...unique, partial: true, columns: ['id'] }] })).toEqual([])
    expect(keyOf({ rowid: 'rowid' })).toEqual(['rowid'])
  })

  test('aborts an in-flight count request when stopped or reloaded', async () => {
    let capturedSignal: AbortSignal | undefined
    const pendingCount = Promise.withResolvers<{ count: string | null }>()
    const customAgent = {
      async stream(_path: string, _body: Record<string, unknown>, onLine: (line: StreamLine) => void) {
        for (const line of page(PAGE))
          onLine(line)
      },
      post(_path: string, _body: Record<string, unknown>, signal?: AbortSignal) {
        capturedSignal = signal
        return pendingCount.promise
      },
    } as unknown as Agent
    const session = new TableSession(customAgent, 'c', table, { filters: [], sorts: [], where: '' }, quiet)
    const loading = session.reload()
    await Promise.resolve()
    await Promise.resolve()
    expect(capturedSignal?.aborted).toBe(false)
    session.stop()
    expect(capturedSignal?.aborted).toBe(true)
    pendingCount.resolve({ count: '999' })
    await loading
    expect(session.total).toBeNull()
  })
})

describe('a query tab', () => {
  test('emits incremental row batches while streaming large results', async () => {
    const events: string[] = []
    const appended: number[] = []
    const streamingAgent = {
      async stream(_path: string, _body: Record<string, unknown>, onLine: (line: StreamLine) => void) {
        onLine({ t: 'statement', index: 0, start: 0, end: 8, sql: 'SELECT 1' })
        onLine({ t: 'columns', columns: [{ name: 'id', type: 'int', kind: 'number' }] })
        onLine({ t: 'rows', rows: [['1'], ['2']] })
        await Bun.sleep(25)
        onLine({ t: 'rows', rows: [['3'], ['4'], ['5']] })
        await Bun.sleep(25)
        onLine({ t: 'done', rows: 5, affected: null, ms: 4, more: false })
        onLine({ t: 'end', transaction: false })
      },
    } as unknown as Agent
    const session = new QuerySession(streamingAgent, 'c', 't', (_s, what, batch) => {
      events.push(what)
      if (batch)
        appended.push(batch.rows.length)
    })
    await session.run('SELECT 1', 0, 1000)
    expect(events).toContain('more')
    expect(appended).toEqual([3])
    expect(session.results[0]!.rows.length).toBe(5)
  })
  test('one result for each statement, and mistakes shown where they are in the editor', async () => {
    const { agent } = fakeAgent([() => [
      { t: 'statement', index: 0, start: 0, end: 8, sql: 'SELECT 1' }, ...page(1), { t: 'statement', index: 1, start: 10, end: 18, sql: 'SELECT x' }, { t: 'error', message: 'nope', offset: 7, ms: 1 }, { t: 'end', transaction: true },
    ]])
    const session = new QuerySession(agent, 'c', 't', () => {})
    await session.run('SELECT 1; SELECT x', 100, 1000)
    expect(session.results.map(result => [result.rows.length, result.problem?.offset])).toEqual([[1, undefined], [0, 117]])
    expect([session.running, session.transaction]).toEqual([false, true])
  })

  test('asks before writing, keeps the last results until then, and goes on when told', async () => {
    const { agent, asked } = fakeAgent([() => [{ t: 'statement', index: 0, start: 0, end: 8, sql: 'SELECT 1' }, ...page(4)], () => [{ t: 'ask', writes: [{ sql: 'DELETE FROM a', everyRow: true }] }], () => [{ t: 'statement', index: 0, start: 0, end: 13, sql: 'DELETE FROM a' }, { t: 'done', rows: 0, affected: 3, ms: 1, more: false }]])
    const session = new QuerySession(agent, 'c', 't', () => {})
    await session.run('SELECT 1', 0, null)
    await session.run('DELETE FROM a', 0, null)
    expect([session.asking?.writes.length, session.results[0]!.rows.length]).toEqual([1, 4])
    await session.asking!.again()
    expect([session.asking, session.results[0]!.affected, asked.at(-1)!.body.confirmed]).toEqual([null, 3, true])
  })

  test('an old mistake is gone once something else runs', async () => {
    const { agent } = fakeAgent([() => [{ t: 'statement', index: 0, start: 0, end: 1, sql: 'x' }, { t: 'error', message: 'no', offset: 0, ms: 1 }], () => [{ t: 'ask', writes: [{ sql: 'DELETE FROM a', everyRow: true }] }]] as never)
    const session = new QuerySession(agent, 'c', 't', () => {})
    await session.run('x', 0, null)
    expect(session.results[0]!.problem?.message).toBe('no')
    await session.run('DELETE FROM a', 0, null)
    expect([session.asking?.writes.length, session.results]).toEqual([1, []])
  })

  test('the statement the caret is in', () => {
    const sql = 'SELECT 1;\nSELECT 2;  \n\nSELECT 3'
    const at = (offset: number): string | undefined => statementAt(sql, offset, 'sqlite')?.sql
    expect([at(0), at(9), at(12), at(21), at(23), at(31)]).toEqual(['SELECT 1', 'SELECT 1', 'SELECT 2', 'SELECT 2', 'SELECT 3', 'SELECT 3'])
    expect(statementAt('  ', 1, 'sqlite')).toBeUndefined()
  })
})

test('cells say what they are', () => {
  const [column, dateCol, jsonCol] = gridColumns([
    { name: 'a', type: 'text', kind: 'text' },
    { name: 'created_at', type: 'timestamp', kind: 'date' },
    { name: 'meta', type: 'jsonb', kind: 'json' },
  ])
  expect([column!.type, dateCol!.type, jsonCol!.type]).toEqual(['string', 'date', 'json'])
  const long = { text: 'abc', length: 9000, ref: 'r' }
  const bytes = { bytes: 2048, hex: 'ff', ref: 'r' }
  const meta = cellMeta(new Map([['0', 'customers']]))
  expect([column!.accessor([null]), column!.accessor([long]), column!.accessor([bytes]), cellText(undefined)]).toEqual([null, 'abc…', '0xff…', null])
  expect([meta(['7'], column!), meta([null], column!), meta([''], column!), meta([bytes], column!)]).toEqual([{ kind: 'link', title: 'customers' }, undefined, { kind: 'empty' }, { kind: 'binary', title: '2.0 KB' }])
  expect([sizeOf(1), sizeOf(900), sizeOf(5_000_000)]).toEqual(['1 byte', '900 bytes', '4.8 MB'])
})

test('staged overlay displays edited values and marks edited or deleted cells', () => {
  const overlay = {
    valueOf: (row: unknown[], colIndex: number) => row[0] === '1' && colIndex === 1 ? 'shipped' : undefined,
    stateOf: (row: unknown[], colIndex: number) => {
      if (row[0] === '2')
        return { kind: 'deleted' as const }
      if (row[0] === '1' && colIndex === 1)
        return { kind: 'edited' as const, original: 'paid' }
      return undefined
    },
  }
  const cols = gridColumns([{ name: 'id', type: 'int', kind: 'number' }, { name: 'status', type: 'text', kind: 'text' }], overlay)
  const meta = cellMeta(new Map(), overlay)
  expect(cols[1]!.accessor(['1', 'paid'])).toBe('shipped')
  expect(cols[1]!.accessor(['3', 'draft'])).toBe('draft')
  expect(meta(['1', 'paid'], cols[1]!)).toEqual({ kind: 'edited', title: 'Original: paid' })
  expect(meta(['2', 'draft'], cols[0]!)).toEqual({ kind: 'deleted', title: 'Staged for deletion' })
  expect(meta(['3', 'draft'], cols[1]!)).toBeUndefined()
})

test('formatCsvRow escapes quotes, commas, newlines, and nulls per RFC 4180', () => {
  expect(formatCsvRow(['1', 'Ada, "Lovelace"', 'line1\nline2', null, 'plain'])).toBe('1,"Ada, ""Lovelace""","line1\nline2",,plain')
})

test('formatMarkdownTable aligns numbers right and escapes pipes and nulls', () => {
  const md = formatMarkdownTable(
    [{ name: 'id', type: 'int', kind: 'number' }, { name: 'note', type: 'text', kind: 'text' }],
    [['1', 'a | b\nc'], ['2', null]],
  )
  expect(md).toBe('| id | note |\n| ---: | --- |\n| 1 | a \\| b c |\n| 2 | *NULL* |')
})

test('summarizeCellRange computes count, distinct, sum, avg, min, and max for multi-cell selections', () => {
  const cols = [
    { name: 'id', type: 'int', kind: 'number' as const },
    { name: 'total', type: 'int', kind: 'number' as const },
  ]
  const rows = [['1', '100'], ['2', '250'], ['3', null], ['4', '250']]
  expect(summarizeCellRange(rows, cols, { from: { row: 0, column: 1 }, to: { row: 0, column: 1 }, rows: 1, columns: 1, keys: ['1'] })).toBe('')
  expect(summarizeCellRange(rows, cols, { from: { row: 0, column: 1 }, to: { row: 3, column: 1 }, rows: 4, columns: 1, keys: ['1'] }))
    .toBe('4 cells · 3 non-null · 2 distinct · Sum 600 · Avg 200 · Min 100 · Max 250')
})

test('formatDisplayValue and gridColumns format Stacks dashboardFormat money, bytes, and percent fields', () => {
  expect(formatDisplayValue('12000', 'money')).toBe('$120.00')
  expect(formatDisplayValue('-50', 'currency')).toBe('-$0.50')
  expect(formatDisplayValue('123456789', 'money')).toBe('$1,234,567.89')
  expect(formatDisplayValue('2048', 'bytes')).toBe('2.0 KB')
  expect(formatDisplayValue('42.5', 'percent')).toBe('42.5%')
  expect(formatDisplayValue(null, 'money')).toBeNull()

  const formats = new Map([['total_cents', 'money'], ['payload_bytes', 'bytes']])
  const cols = gridColumns([
    { name: 'total_cents', type: 'bigint', kind: 'number' },
    { name: 'payload_bytes', type: 'int', kind: 'number' },
  ], null, formats)
  expect(cols[0]!.accessor(['1999', '4096'])).toBe('$19.99')
  expect(cols[1]!.accessor(['1999', '4096'])).toBe('4.0 KB')
})

test('parseExplainNodes renders visual plan trees with scan warnings for Postgres, MySQL, and SQLite', () => {
  const pg = parseExplainNodes({
    format: 'json',
    raw: [{
      Plan: {
        'Node Type': 'Sort',
        'Total Cost': 200,
        'Plan Rows': 50,
        'Plans': [{ 'Node Type': 'Seq Scan', 'Relation Name': 'orders', 'Total Cost': 100, 'Plan Rows': 50 }],
      },
    }],
  })
  expect(pg.map(n => [n.label, n.depth, n.sharePct, n.warn])).toEqual([
    ['Sort', 0, 100, false],
    ['Seq Scan', 1, 50, true],
  ])

  const sqlite = parseExplainNodes({
    format: 'table',
    columns: [{ name: 'id' }, { name: 'parent' }, { name: 'notused' }, { name: 'detail' }],
    rows: [
      ['2', '0', '0', 'SCAN orders'],
      ['4', '2', '0', 'SEARCH customers USING INTEGER PRIMARY KEY (rowid=?)'],
    ],
  })
  expect(sqlite.map(n => [n.depth, n.warn])).toEqual([[0, true], [1, false]])
})
