import type { PageRequest } from '../../../QueryBird/sql/select'
import { Action } from '@stacksjs/actions'
import { stream } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { browseSql } from '../../../QueryBird/sql/browse'
import { pageSql } from '../../../QueryBird/sql/select'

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
      const page = request.all() as unknown as PageRequest
      const sql = browseSql(dialect => pageSql({ ...page, limit: Math.min(Number(page.limit) || 300, MOST) }, dialect), runtime.pool.about(id)!.dialect)
      await runtime.pool.run(id, { lane: BROWSE, sql, limit: null }, send)
    }, () => void runtime.pool.cancel(id, BROWSE).catch(() => {}))
  },
})
