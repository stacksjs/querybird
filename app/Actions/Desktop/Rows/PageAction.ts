import type { RunEvent } from '../../../QueryBird/engines/types'
import type { PageRequest } from '../../../QueryBird/sql/select'
import { Action } from '@stacksjs/actions'
import { stream } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, maskedColumnsForTable } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { browseSql } from '../../../QueryBird/sql/browse'
import { pageSql } from '../../../QueryBird/sql/select'
import { MASKED_PLACEHOLDER } from '../../../QueryBird/stacks/model-rules'

/** The most rows one request may ask for. */
const MOST = 1000

export default new Action({
  name: 'Rows of a table',
  description: 'One stretch of a table, sorted and filtered by the database.',
  method: 'POST',

  handle(request) {
    const id = request.getParam('id')
    return stream(async (send) => {
      const connection = findConnection(id)
      await ensureOpen(connection)
      const body = request.all() as Record<string, unknown>
      const page = body as unknown as PageRequest
      const masked = maskedColumnsForTable(connection, page.table.name)
      const revealed = new Set(Array.isArray(body.revealedColumns) ? body.revealedColumns.map(c => String(c).toLowerCase()) : [])
      const dialect = runtime.pool.about(id)!.dialect
      const paged = { ...page, limit: Math.min(Number(page.limit) || 300, MOST) }
      const sql = page.where?.trim() ? browseSql(d => pageSql(paged, d), dialect) : pageSql(paged, dialect)
      let maskedIndexes: number[] = []

      await runtime.pool.run(id, { lane: BROWSE, sql, limit: null }, (event: RunEvent) => {
        if (event.t === 'columns') {
          maskedIndexes = []
          if (masked.size > 0) {
            for (let idx = 0; idx < event.columns.length; idx++) {
              const lower = event.columns[idx]!.name.toLowerCase()
              if (masked.has(lower) && !revealed.has(lower))
                maskedIndexes.push(idx)
            }
          }
          send(event)
          return
        }
        if (event.t === 'rows' && maskedIndexes.length > 0) {
          const rows = event.rows
          const maskedRows = new Array(rows.length)
          for (let r = 0; r < rows.length; r++) {
            const copy = rows[r]!.slice()
            for (let k = 0; k < maskedIndexes.length; k++) {
              const idx = maskedIndexes[k]!
              if (copy[idx] !== null && copy[idx] !== undefined)
                copy[idx] = MASKED_PLACEHOLDER
            }
            maskedRows[r] = copy
          }
          send({ t: 'rows', rows: maskedRows })
          return
        }
        send(event)
      })
    }, () => void runtime.pool.cancel(id, BROWSE).catch(() => {}))
  },
})
