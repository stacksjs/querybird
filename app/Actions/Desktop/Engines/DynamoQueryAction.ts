import type { DynamoQueryRequest } from '../../../QueryBird/engines/dynamodb'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Query DynamoDB items',
  description: 'Queries a DynamoDB table or index by key, or runs an explicit scan.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      const body = request.all() as unknown as DynamoQueryRequest
      return runtime.pool.request(id, BROWSE, 'dynamoQuery', body)
    })
  },
})
