import type { SavedTab } from '../../../QueryBird/workspaces'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'
import { saveWorkspace } from '../../../QueryBird/workspaces'

export default new Action({
  name: 'Save a workspace',
  description: 'Keeps the open tabs with their unsaved text.',
  method: 'PUT',

  handle(request) {
    return answer(() => saveWorkspace(findConnection(request.getParam('id')), request.get('tabs') as SavedTab[] ?? [], request.get('layout') as object ?? {}))
  },
})
