import type { ScannedStatement, SupportedDialect } from 'bun-query-builder/inspect'
import type { Cell, ResultColumn } from '../../app/QueryBird/engines/types'
import type { Agent } from './agent-client'
import { scanStatements } from 'bun-query-builder/inspect'

export interface QueryResult {
  sql: string
  columns: ResultColumn[]
  rows: Cell[][]
  affected: number | null
  ms: number
  /** There were more rows than were asked for. */
  more: boolean
  problem?: { message: string, code?: string, stopped?: boolean, /** Where in the editor's text. */ offset?: number }
}

export interface Write { sql: string, everyRow: boolean }

export interface QueryRowBatch {
  index: number
  rows: Cell[][]
}

/** What a query tab has run, and what it is running. Rows stay out of signals, as in a table's session. */
export class QuerySession {
  results: QueryResult[] = []
  running = false
  /** Set while the database waits for an answer about writing. */
  asking: { writes: Write[], again: () => Promise<void> } | null = null
  refused = ''
  transaction = false
  private request: AbortController | undefined

  constructor(private readonly agent: Agent, readonly connection: string, readonly tab: string, private readonly onChange: (session: QuerySession, what: 'state' | 'rows' | 'more', batch?: QueryRowBatch) => void) {}

  /** Runs a script that starts at `base` in the editor, so a mistake can be shown in place. */
  async run(sql: string, base: number, limit: number | null, confirmed = false): Promise<void> {
    if (this.running || !sql.trim())
      return
    this.running = true
    this.asking = null
    this.refused = ''
    // Rows stay on show until new ones come. An old mistake would look like this run's.
    if (this.results.some(({ problem }) => problem))
      this.results = []
    const results: QueryResult[] = []
    let start = base
    let paintedIndex = -1
    let pendingRows: Cell[][] = []
    let pendingFrame = 0
    let rowsDirty = false
    let hadError = false
    const latest = (): QueryResult => results.at(-1) ?? results[results.push(empty(sql)) - 1]!
    const flushPending = (): void => {
      pendingFrame = 0
      if (!pendingRows.length)
        return
      const index = results.length - 1
      const batch = pendingRows
      pendingRows = []
      if (paintedIndex !== index) {
        paintedIndex = index
        this.results = results
        this.onChange(this, 'rows')
      }
      else {
        this.onChange(this, 'more', { index, rows: batch })
      }
    }
    const scheduleFlush = (): void => {
      if (pendingFrame)
        return
      if (typeof requestAnimationFrame === 'function')
        pendingFrame = requestAnimationFrame(flushPending)
      else
        flushPending()
    }
    const cancelFlush = (): void => {
      if (pendingFrame && typeof cancelAnimationFrame === 'function')
        cancelAnimationFrame(pendingFrame)
      pendingFrame = 0
      pendingRows = []
    }
    this.onChange(this, 'state')
    this.request = new AbortController()
    try {
      await this.agent.stream(`/connections/${this.connection}/run`, { tab: this.tab, sql, limit, confirmed }, (line) => {
        if (line.t === 'ask') {
          this.asking = { writes: line.writes, again: () => this.run(sql, base, limit, true) }
        }
        else if (line.t === 'refused') {
          this.refused = line.reason
        }
        else if (line.t === 'statement') {
          cancelFlush()
          results.push(empty(line.sql))
          this.results = results
          start = base + line.start
          rowsDirty = true
        }
        else if (line.t === 'columns') {
          latest().columns = line.columns
          rowsDirty = true
        }
        else if (line.t === 'rows') {
          const target = latest().rows
          for (let i = 0; i < line.rows.length; i++) {
            const row = line.rows[i]!
            target.push(row)
            pendingRows.push(row)
          }
          rowsDirty = true
          scheduleFlush()
        }
        else if (line.t === 'done') {
          cancelFlush()
          Object.assign(latest(), { affected: line.affected, ms: line.ms, more: line.more })
          paintedIndex = results.length - 1
          rowsDirty = false
          this.onChange(this, 'rows')
        }
        else if (line.t === 'error') {
          cancelFlush()
          this.results = results
          Object.assign(latest(), { ms: line.ms, problem: { message: line.message, code: line.code, stopped: line.cancelled, ...(line.offset === undefined ? {} : { offset: start + line.offset }) } })
          rowsDirty = true
          hadError = true
        }
        else if (line.t === 'end') {
          this.transaction = line.transaction
        }
      }, this.request.signal)
    }
    catch (error) {
      cancelFlush()
      this.results = results
      latest().problem = { message: (error as Error).message }
      rowsDirty = true
      hadError = true
    }
    cancelFlush()
    this.running = false
    this.onChange(this, rowsDirty || hadError ? 'rows' : 'state')
  }

  /** Asks the database to stop. What arrived before that stays. */
  async stop(): Promise<void> {
    if (this.running)
      await this.agent.post(`/connections/${this.connection}/cancel`, { tab: this.tab }).catch(() => this.request?.abort())
  }

  async close(): Promise<void> {
    await this.agent.post(`/connections/${this.connection}/release`, { tab: this.tab }).catch(() => {})
  }
}

const empty = (sql: string): QueryResult => ({ sql, columns: [], rows: [], affected: null, ms: 0, more: false })

/** The statement the caret is in, or the one just before it on the same line, or else the next. */
export function statementAt(sql: string, offset: number, dialect: SupportedDialect): ScannedStatement | undefined {
  const statements = scanStatements(sql, dialect)
  const inside = statements.find(({ start, end }) => start <= offset && offset <= end)
  if (inside)
    return inside
  const before = statements.findLast(({ end }) => end < offset)
  return before && !sql.slice(before.end, offset).includes('\n') ? before : statements.find(({ start }) => start > offset) ?? before
}
