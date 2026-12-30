import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { saveConnection } from '../../../QueryBird/connection-form'
import { findConnection } from '../../../QueryBird/connections'

export default new Action({
  name: 'Change connection',
  description: 'Changes a connection. Without a new password, the saved one stays.',
  method: 'PATCH',

  handle(request) {
    return answer(async () => ({ connection: await saveConnection(request.all(), findConnection(request.getParam('id'))) }))
  },
})
