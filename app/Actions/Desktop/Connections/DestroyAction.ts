import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { deleteConnection, findConnection } from '../../../QueryBird/connections'

export default new Action({
  name: 'Remove connection',
  description: 'Removes a connection with its password, tabs and history. The database itself is not touched.',
  method: 'DELETE',

  handle(request) {
    return answer(() => deleteConnection(findConnection(request.getParam('id'))))
  },
})
