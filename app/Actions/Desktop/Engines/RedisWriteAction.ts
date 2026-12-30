import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Write or delete Redis key',
  description: 'Updates a Redis key value/TTL or deletes it when action is delete.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This Redis connection is read-only.', code: 'READ_ONLY' })
      await ensureOpen(connection)
      const key = String(request.get('key') ?? '')
      if (request.get('op') === 'delete')
        return runtime.pool.request(id, BROWSE, 'redisDel', { key })
      return runtime.pool.request(id, BROWSE, 'redisSet', {
        key,
        type: String(request.get('type') ?? 'string'),
        value: request.get('value'),
        ttl: request.get('ttl') as number | null | undefined,
      })
    })
  },
})
