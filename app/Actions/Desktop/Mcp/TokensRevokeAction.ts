import { Action } from '@stacksjs/actions'
import McpToken from '../../../Models/Desktop/McpToken'
import { answer } from '../../../QueryBird/answer'
import { EngineFailure } from '../../../QueryBird/engines/errors'

export default new Action({
  name: 'Revoke MCP token',
  description: 'Revokes an MCP bearer token immediately so it can no longer authenticate.',
  method: 'DELETE',

  handle(request) {
    return answer(() => {
      const uuid = request.getParam('id')
      const token = McpToken.where('uuid', uuid).first()
      if (!token)
        throw new EngineFailure({ message: 'MCP token not found.', code: 'NOT_FOUND' })
      McpToken.where('id', token.id).update({ revoked_at: new Date().toISOString() } as never)
      return { ok: true }
    })
  },
})
