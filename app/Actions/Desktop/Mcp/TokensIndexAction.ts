import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import McpToken from '../../../Models/Desktop/McpToken'

export default new Action({
  name: 'List MCP tokens',
  description: 'Lists MCP tokens with hashes hidden and usage timestamps.',
  method: 'GET',

  handle() {
    return response.json({
      tokens: McpToken.orderBy('id', 'desc').get().map(t => t.toJSON()),
    })
  },
})
