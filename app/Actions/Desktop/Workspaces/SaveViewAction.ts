import type { SavedView } from '../../../QueryBird/workspaces'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'
import { deleteTableView, saveTableView } from '../../../QueryBird/workspaces'

export default new Action({
  name: 'Remember how a table looks',
  description: 'Keeps a table\'s column widths, order, filters and named views.',
  method: 'PUT',

  handle(request) {
    return answer(() => {
      const connection = findConnection(request.getParam('id'))
      const body = request.all() as Record<string, unknown>
      if (body.op === 'delete' && typeof body.uuid === 'string')
        return { ok: deleteTableView(connection, body.uuid) }
      return { view: saveTableView(connection, body as unknown as SavedView) }
    })
  },
})
