import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { rememberedCatalog } from '../../../QueryBird/catalog'
import { findConnection } from '../../../QueryBird/connections'
import { runtime } from '../../../QueryBird/runtime'
import { restoreWorkspace, tableViews } from '../../../QueryBird/workspaces'

export default new Action({
  name: 'Restore a workspace',
  description: 'The tabs, layout and structure as they were left, without connecting.',
  method: 'GET',

  handle(request) {
    return answer(() => {
      const connection = findConnection(request.getParam('id'))
      return {
        connection: connection.toJSON(),
        about: runtime.pool.about(connection.uuid!) ?? null,
        catalog: rememberedCatalog(connection),
        views: tableViews(connection),
        ...restoreWorkspace(connection),
      }
    })
  },
})
