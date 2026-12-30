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

/** What a query tab has run, and what it is running. Rows stay out of signals, as in a table's session. */
export class QuerySession {
  results: QueryResult[] = []
  running = false
  /** Set while the database waits for an answer about writing. */
  asking: { writes: Write[], again: () => Promise<void> } | null = null
  refused = ''
  transaction = false
  private request: AbortController | undefined

  constructor(private readonly agent: Agent, readonly connection: string, readonly tab: string, private readonly onChange: (session: QuerySession, what: 'state' | 'rows') => void) {}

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
    const latest = (): QueryResult => results.at(-1) ?? results[results.push(empty(sql)) - 1]!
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
          results.push(empty(line.sql))
          this.results = results
          start = base + line.start
        }
        else if (line.t === 'columns') {
          latest().columns = line.columns
        }
        else if (line.t === 'rows') {
          for (const row of line.rows)
            latest().rows.push(row)
        }
        else if (line.t === 'done') {
          Object.assign(latest(), { affected: line.affected, ms: line.ms, more: line.more })
          this.onChange(this, 'rows')
        }
        else if (line.t === 'error') {
          this.results = results
          Object.assign(latest(), { ms: line.ms, problem: { message: line.message, code: line.code, stopped: line.cancelled, ...(line.offset === undefined ? {} : { offset: start + line.offset }) } })
        }
        else if (line.t === 'end') {
          this.transaction = line.transaction
        }
      }, this.request.signal)
    }
    catch (error) {
      this.results = results
      latest().problem = { message: (error as Error).message }
    }
    this.running = false
    this.onChange(this, 'rows')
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
