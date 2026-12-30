import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Close connection',
  description: 'Disconnects, stopping whatever is still running.',
  method: 'POST',

  handle(request) {
    return answer(() => runtime.pool.close(request.getParam('id')))
  },
})
