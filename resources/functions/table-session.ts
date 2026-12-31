import type { CatalogTable } from 'bun-query-builder/inspect'
import type { Cell, ResultColumn } from '../../app/QueryBird/engines/types'
import type { Filter, KeysetColumn, KeysetCursor, Sort } from '../../app/QueryBird/sql/select'
import type { Agent } from './agent-client'
import { MASKED_PLACEHOLDER } from '../../app/QueryBird/stacks/model-rules'

export const PAGE = 300

export interface TableQuery { filters: Filter[], sorts: Sort[], where: string, revealedColumns?: string[] }
export interface TableSessionEvents {
  /** The first page of a new question. */
  onRows: (session: TableSession) => void
  /** More of the same. */
  onMore: (session: TableSession, rows: Cell[][]) => void
  /** Loading, counting or failing. */
  onState: (session: TableSession) => void
}

/**
 * One table being looked at: which rows are here, and how to get the next.
 * Rows are kept out of signals, because a hundred thousand of them would be
 * compared on every change.
 */
export class TableSession {
  columns: ResultColumn[] = []
  rows: Cell[][] = []
  loading = false
  /** Whether the last row of the table is here. */
  complete = false
  /** The exact number of rows that match, once counted. */
  total: number | null = null
  ms = 0
  problem = ''
  private request: AbortController | undefined
  private countRequest: AbortController | undefined
  /** Each question gets a number, so an answer to an earlier one is dropped. */
  private turn = 0

  constructor(private readonly agent: Agent, readonly connection: string, readonly table: CatalogTable, public query: TableQuery, private readonly events: TableSessionEvents) {}

  /** What the database sorts by after the chosen columns, so pages follow each other. */
  get key(): string[] {
    const { primaryKey, rowid, indexes, columns } = this.table
    if (primaryKey.length)
      return primaryKey
    if (rowid)
      return [rowid]
    const required = new Set(columns.filter(column => !column.nullable).map(column => column.name))
    return indexes.find(index => index.unique && !index.partial && index.columns.every(column => required.has(column)))?.columns ?? []
  }

  get page() {
    const { filters, sorts, where, revealedColumns } = this.query
    return {
      table: { schema: this.table.schema || null, name: this.table.name },
      filters,
      sorts,
      key: this.key,
      ...(where.trim() ? { where } : {}),
      ...(revealedColumns?.length ? { revealedColumns } : {}),
    }
  }

  ask(query: Partial<TableQuery>): Promise<void> {
    this.query = { ...this.query, ...query }
    return this.reload()
  }

  async reload(): Promise<void> {
    this.request?.abort()
    this.countRequest?.abort()
    this.complete = false
    this.total = null
    await this.load(0)
    if (this.problem || this.request?.signal.aborted)
      return
    if (this.complete)
      this.total = this.rows.length
    else
      await this.count()
    this.events.onState(this)
  }

  async more(): Promise<void> {
    if (!this.loading && !this.complete && !this.problem)
      await this.load(this.rows.length)
  }

  stop(): void {
    this.request?.abort()
    this.countRequest?.abort()
    this.loading = false
    this.events.onState(this)
  }

  /** Builds a keyset cursor from the last loaded row when every ordering column is non-nullable and has an exact scalar value. */
  private buildCursor(): KeysetCursor | undefined {
    const key = this.key
    if (!key.length || !this.rows.length || !this.columns.length)
      return undefined
    const lastRow = this.rows.at(-1)!
    const order: { column: string, direction: 'asc' | 'desc' }[] = [
      ...this.query.sorts,
      ...key.filter(col => !this.query.sorts.some(sort => sort.column === col)).map(col => ({ column: col, direction: 'asc' as const })),
    ]
    const tableCols = new Map(this.table.columns.map(col => [col.name, col]))
    const columns: KeysetColumn[] = []
    const values: string[] = []
    for (const item of order) {
      // Nullable ordering columns can place NULLs after non-nulls (e.g. SQLite DESC, Postgres ASC);
      // standard `<` / `>` keyset predicates evaluate NULL comparisons to UNKNOWN and would skip them.
      const tableCol = tableCols.get(item.column)
      if (tableCol && tableCol.nullable !== false)
        return undefined
      const idx = this.columns.findIndex(col => col.name === item.column)
      if (idx < 0)
        return undefined
      const meta = this.columns[idx]!
      if (meta.kind === 'binary')
        return undefined
      const cell = lastRow[idx]
      if (typeof cell !== 'string' || cell === MASKED_PLACEHOLDER)
        return undefined
      columns.push({ column: item.column, kind: meta.kind, direction: item.direction })
      values.push(cell)
    }
    return { columns, values }
  }

  private async load(offset: number): Promise<void> {
    const request = this.request = new AbortController()
    const turn = ++this.turn
    this.loading = true
    this.problem = ''
    this.events.onState(this)
    const rows: Cell[][] = []
    let columns: ResultColumn[] = []
    const cursor = offset > 0 ? this.buildCursor() : undefined
    const payload = cursor
      ? { ...this.page, limit: PAGE, cursor }
      : { ...this.page, limit: PAGE, offset }
    try {
      await this.agent.stream(`/connections/${this.connection}/rows`, payload, (line) => {
        if (line.t === 'columns')
          columns = line.columns
        else if (line.t === 'rows')
          rows.push(...line.rows)
        else if (line.t === 'done' && turn === this.turn)
          this.ms = line.ms
        else if (line.t === 'error' && turn === this.turn)
          this.problem = line.message
      }, request.signal)
    }
    catch (error) {
      if (turn === this.turn && !request.signal.aborted)
        this.problem = (error as Error).message
    }
    if (turn !== this.turn || request.signal.aborted)
      return
    this.loading = false
    if (!this.problem) {
      this.complete = rows.length < PAGE
      if (offset === 0) {
        this.columns = columns
        this.rows = rows
        this.events.onRows(this)
      }
      else {
        for (let i = 0; i < rows.length; i++)
          this.rows.push(rows[i]!)
        this.events.onMore(this, rows)
      }
      if (this.complete)
        this.total = this.rows.length
    }
    this.events.onState(this)
  }

  /** Counting is a courtesy: without an answer the server's own estimate stands. */
  private async count(): Promise<void> {
    const turn = this.turn
    this.countRequest?.abort()
    const controller = this.countRequest = new AbortController()
    try {
      const { count } = await this.agent.post<{ count: string | null }>(`/connections/${this.connection}/count`, this.page, controller.signal)
      if (turn === this.turn && !controller.signal.aborted && count !== null)
        this.total = Number(count)
    }
    catch { /* The rows are here; how many there are is not worth a complaint. */ }
  }
}
