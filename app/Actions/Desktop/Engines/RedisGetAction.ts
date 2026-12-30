import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Inspect Redis key',
  description: 'Reads a Redis key value, type, TTL and memory usage.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      return runtime.pool.request(id, BROWSE, 'redisGet', {
        key: String(request.get('key') ?? ''),
      })
    })
  },
})
