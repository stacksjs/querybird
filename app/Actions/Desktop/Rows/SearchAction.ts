import type { ResultColumn, RunEvent } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { readCatalogNow, rememberedCatalog } from '../../../QueryBird/catalog'
import { ensureOpen, findConnection, maskedColumnsForTable } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { buildTableSearchSql } from '../../../QueryBird/sql/search'
import { FRAMEWORK_TABLES } from '../../../QueryBird/stacks/model-rules'

export interface GlobalSearchMatch {
  schema: string
  table: string
  column: string
  kind: ResultColumn['kind']
  rowsMatched: number
  sample: string
}

export default new Action({
  name: 'Global database search',
  description: 'Searches across tables for a matching value while excluding masked columns.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const term = String(request.get('term') ?? '').trim()
      if (!term)
        throw new EngineFailure({ message: 'Type a value to search across tables.', code: 'INCOMPLETE' })

      await ensureOpen(connection)
      const about = runtime.pool.about(id)!
      if (about.nonSql)
        throw new EngineFailure({ message: 'Global table search is supported on SQL databases.', code: 'UNSUPPORTED' })

      const catalog = rememberedCatalog(connection) ?? await readCatalogNow(connection)
      const baseTables = catalog.tables
        .filter(t => t.kind === 'table')
        .toSorted((a, b) => Number(FRAMEWORK_TABLES.has(a.name.toLowerCase())) - Number(FRAMEWORK_TABLES.has(b.name.toLowerCase())) || a.name.localeCompare(b.name))
      const maxTables = Math.min(40, Math.max(1, Number(request.get('maxTables')) || 40))
      const targetTables = baseTables.slice(0, maxTables)
      const lowerTerm = term.toLowerCase()
      const matches: GlobalSearchMatch[] = []

      for (const table of targetTables) {
        const masked = maskedColumnsForTable(connection, table.name)
        const plan = buildTableSearchSql(table, term, about.dialect, masked, 20)
        if (!plan)
          continue
        let cols: ResultColumn[] = []
        const rows: unknown[][] = []
        try {
          await runtime.pool.run(id, { lane: BROWSE, sql: plan.sql, limit: 20 }, (ev: RunEvent) => {
            if (ev.t === 'columns')
              cols = ev.columns
            else if (ev.t === 'rows')
              rows.push(...ev.rows)
          })
        }
        catch {
          continue
        }
        if (!rows.length)
          continue

        const hitCounts = new Map<number, { count: number, sample: string }>()
        for (const row of rows) {
          for (let c = 0; c < cols.length; c++) {
            const raw = row[c]
            const text = typeof raw === 'string' ? raw : raw && typeof raw === 'object' && 'text' in raw ? String((raw as { text: string }).text) : ''
            if (text && text.toLowerCase().includes(lowerTerm)) {
              const prev = hitCounts.get(c)
              if (prev)
                prev.count++
              else
                hitCounts.set(c, { count: 1, sample: text.slice(0, 90) })
            }
          }
        }
        for (const [colIdx, info] of hitCounts) {
          const meta = cols[colIdx]!
          matches.push({
            schema: table.schema,
            table: table.name,
            column: meta.name,
            kind: meta.kind,
            rowsMatched: info.count,
            sample: info.sample,
          })
        }
      }

      return {
        term,
        scannedTables: targetTables.length,
        totalTables: baseTables.length,
        matches,
      }
    })
  },
})
