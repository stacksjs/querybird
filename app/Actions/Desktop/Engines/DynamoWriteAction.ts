import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { assertWriteAllowed, recordActionRun } from '../../../QueryBird/guard'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Write or delete DynamoDB item',
  description: 'Puts or deletes an item in a DynamoDB table.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const op = request.get('op') === 'delete' ? 'delete' : 'put'
      const table = String(request.get('table') ?? '')
      assertWriteAllowed(connection, {
        confirmed: request.get('confirmed'),
        confirmProduction: request.get('confirmProduction'),
      }, op === 'delete' ? `deleting a DynamoDB item from "${table}"` : `writing a DynamoDB item to "${table}"`)

      await ensureOpen(connection)
      const started = performance.now()
      const label = op === 'delete' ? `DeleteItem ${table}` : `PutItem ${table}`
      try {
        const result = op === 'delete'
          ? await runtime.pool.request(id, BROWSE, 'dynamoDelete', { table, key: request.get('key') as Record<string, unknown> })
          : await runtime.pool.request(id, BROWSE, 'dynamoPut', { table, item: request.get('item') as Record<string, unknown> })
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
