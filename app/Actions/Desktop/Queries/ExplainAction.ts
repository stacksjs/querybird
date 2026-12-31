import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Explain query',
  description: 'Returns the query execution plan without executing writes.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      await ensureOpen(findConnection(id))
      const tab = request.get('tab')
      const about = runtime.pool.about(id)
      // On SQLite, EXPLAIN QUERY PLAN is non-blocking (<1ms): reuse the warm BROWSE worker
      // instead of spawning a dedicated ~200MB standalone worker just to explain one query.
      const lane = about?.dialect === 'sqlite' ? BROWSE : `tab:${tab ?? 'explain'}`
      const sql = String(request.get('sql') ?? '')
      try {
        return await runtime.pool.request(id, lane, 'explain', { lane, sql })
      }
      finally {
        if (lane !== BROWSE && !tab)
          runtime.pool.releaseEphemeralLane(id, lane)
      }
    })
  },
})
