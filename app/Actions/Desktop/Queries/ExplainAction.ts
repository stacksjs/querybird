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
      const lane = `tab:${request.get('tab') ?? 'explain'}`
      const sql = String(request.get('sql') ?? '')
      return runtime.pool.request(id, lane, 'explain', { lane, sql })
    })
  },
})
