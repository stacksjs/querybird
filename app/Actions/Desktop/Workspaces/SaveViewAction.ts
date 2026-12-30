import type { SavedView } from '../../../QueryBird/workspaces'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'
import { saveTableView } from '../../../QueryBird/workspaces'

export default new Action({
  name: 'Remember how a table looks',
  description: 'Keeps a table\'s column widths, order and sorting.',
  method: 'PUT',

  handle(request) {
    return answer(() => saveTableView(findConnection(request.getParam('id')), request.all() as unknown as SavedView))
  },
})
