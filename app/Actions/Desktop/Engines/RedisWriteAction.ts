import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { assertWriteAllowed, recordActionRun } from '../../../QueryBird/guard'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Write or delete Redis key',
  description: 'Updates a Redis key value/TTL or deletes it when action is delete.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const op = request.get('op') === 'delete' ? 'delete' : 'set'
      const key = String(request.get('key') ?? '')
      assertWriteAllowed(connection, {
        confirmed: request.get('confirmed'),
        confirmProduction: request.get('confirmProduction'),
      }, op === 'delete' ? `deleting Redis key "${key}"` : `modifying Redis key "${key}"`)

      await ensureOpen(connection)
      const started = performance.now()
      const label = op === 'delete' ? `DEL ${JSON.stringify(key)}` : `SET ${String(request.get('type') ?? 'string')} ${JSON.stringify(key)}`
      try {
        const result = op === 'delete'
          ? await runtime.pool.request(id, BROWSE, 'redisDel', { key })
          : await runtime.pool.request(id, BROWSE, 'redisSet', {
              key,
              type: String(request.get('type') ?? 'string'),
              value: request.get('value'),
              ttl: request.get('ttl') as number | null | undefined,
            })
        recordActionRun(connection, 'grid', label, { ok: true, durationMs: performance.now() - started, affectedRows: 1 })
        return result
      }
      catch (error) {
        recordActionRun(connection, 'grid', label, { ok: false, durationMs: performance.now() - started, errorMessage: (error as Error).message })
        throw error
      }
    })
  },
})
