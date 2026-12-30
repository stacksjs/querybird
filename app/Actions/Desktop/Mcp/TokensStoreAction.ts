import { Action } from '@stacksjs/actions'
import McpToken, { MCP_PERMISSIONS } from '../../../Models/Desktop/McpToken'
import { answer } from '../../../QueryBird/answer'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { generateMcpToken } from '../../../QueryBird/mcp/server'

export default new Action({
  name: 'Create MCP token',
  description: 'Generates a new MCP bearer token, storing only its SHA-256 hash and returning plaintext once.',
  method: 'POST',

  handle(request) {
    return answer(() => {
      const name = String(request.get('name') ?? '').trim()
      if (!name)
        throw new EngineFailure({ message: 'Give this MCP token a name.', code: 'INCOMPLETE' })
      const rawPerm = String(request.get('permission') ?? 'read')
      const permission = MCP_PERMISSIONS.find(p => p === rawPerm) ?? 'read'
      const connectionIds = request.get('connectionIds')
      const { plaintext, tokenHash } = generateMcpToken()

      const record = McpToken.create({
        name,
        token_hash: tokenHash,
        permission,
        connection_ids: Array.isArray(connectionIds) ? JSON.stringify(connectionIds.map(String)) : null,
      } as never)

      return {
        token: record.toJSON(),
        plaintext,
      }
    }, 201)
  },
})
