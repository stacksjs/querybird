import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Scan Redis keys',
  description: 'Scans Redis keys incrementally using SCAN (never KEYS).',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      return runtime.pool.request(id, BROWSE, 'redisScan', {
        pattern: String(request.get('pattern') ?? '*'),
        cursor: String(request.get('cursor') ?? '0'),
        count: Number(request.get('count') ?? 100) || 100,
      })
    })
  },
})
