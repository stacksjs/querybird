import type { ResultColumn, RunEvent } from '../../../QueryBird/engines/types'
import type { PageRequest } from '../../../QueryBird/sql/select'
import { Action } from '@stacksjs/actions'
import { stream } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, maskedColumnsForTable } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { browseSql } from '../../../QueryBird/sql/browse'
import { pageSql } from '../../../QueryBird/sql/select'
import { maskRowCells } from '../../../QueryBird/stacks/models'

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
      const sql = browseSql(dialect => pageSql({ ...page, limit: Math.min(Number(page.limit) || 300, MOST) }, dialect), runtime.pool.about(id)!.dialect)
      let currentColumns: ResultColumn[] = []

      await runtime.pool.run(id, { lane: BROWSE, sql, limit: null }, (event: RunEvent) => {
        if (event.t === 'columns') {
          currentColumns = event.columns
          send(event)
          return
        }
        if (event.t === 'rows' && masked.size > 0) {
          const { rows } = maskRowCells(currentColumns, event.rows, masked, revealed)
          send({ t: 'rows', rows })
          return
        }
        send(event)
      })
    }, () => void runtime.pool.cancel(id, BROWSE).catch(() => {}))
  },
})
