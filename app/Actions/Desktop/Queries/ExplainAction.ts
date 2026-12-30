import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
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
      const lane = `tab:${tab ?? 'explain'}`
      const sql = String(request.get('sql') ?? '')
      try {
        return await runtime.pool.request(id, lane, 'explain', { lane, sql })
      }
      finally {
        if (!tab)
          runtime.pool.releaseEphemeralLane(id, lane)
      }
    })
  },
})
