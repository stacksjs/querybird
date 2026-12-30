import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Write or delete DynamoDB item',
  description: 'Puts or deletes an item in a DynamoDB table.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This DynamoDB connection is read-only.', code: 'READ_ONLY' })
      await ensureOpen(connection)
      const table = String(request.get('table') ?? '')
      if (request.get('op') === 'delete') {
        const key = request.get('key') as Record<string, unknown>
        return runtime.pool.request(id, BROWSE, 'dynamoDelete', { table, key })
      }
      const item = request.get('item') as Record<string, unknown>
      return runtime.pool.request(id, BROWSE, 'dynamoPut', { table, item })
    })
  },
})
