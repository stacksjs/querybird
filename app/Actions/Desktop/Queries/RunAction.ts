import { Action } from '@stacksjs/actions'
import { stream } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { recordRuns } from '../../../QueryBird/history'
import { runtime } from '../../../QueryBird/runtime'
import { reviewScript } from '../../../QueryBird/sql/policy'

export default new Action({
  name: 'Run a query',
  description: 'Runs a script and sends its results as they come. Writes are asked about first.',
  method: 'POST',

  handle(request) {
    const id = request.getParam('id')
    const lane = `tab:${request.get('tab')}`
    return stream(async (send) => {
      const connection = findConnection(id)
      await ensureOpen(connection)
      const sql = String(request.get('sql') ?? '')
      const review = reviewScript(sql, runtime.pool.about(id)!.dialect, connection.access_mode)
      if (review.verdict === 'refuse')
        return send({ t: 'refused', reason: review.reason })
      if (review.verdict === 'ask' && request.get('confirmed') !== true)
        return send({ t: 'ask', writes: review.writes })
      const record = recordRuns(connection, 'editor')
      const limit = Number(request.get('limit')) || null
      await runtime.pool.run(id, { lane, sql, limit }, (event) => { record(event); send(event) }).catch((error) => {
        // A stopped SQLite process cannot say so itself.
        record({ t: 'error', message: error.message, cancelled: error.detail?.cancelled, ms: 0 })
        throw error
      })
    }, () => void runtime.pool.cancel(id, lane).catch(() => {}))
  },
})
