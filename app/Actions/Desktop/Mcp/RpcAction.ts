import type { JsonRpcRequest } from '../../../QueryBird/mcp/server'
import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import { authenticateMcpBearer, handleMcpRpc } from '../../../QueryBird/mcp/server'

export default new Action({
  name: 'MCP JSON-RPC endpoint',
  description: 'Opt-in local MCP server authenticated via Bearer token (SHA-256 hashed in mcp_tokens).',
  method: 'POST',

  async handle(request) {
    try {
      const auth = request.header('authorization') ?? request.header('Authorization')
      const token = authenticateMcpBearer(auth)
      const body = request.all() as unknown as JsonRpcRequest
      const result = await handleMcpRpc(token, body)
      return response.json(result)
    }
    catch (error) {
      const msg = (error as Error).message || 'Unauthorized'
      const code = (error as { detail?: { code?: string } }).detail?.code === 'UNAUTHORIZED' ? 401 : 400
      return response.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: msg } }, code)
    }
  },
})
