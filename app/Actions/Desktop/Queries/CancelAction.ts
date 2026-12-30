import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Stop a query',
  description: 'Stops what a tab is running, on the server too.',
  method: 'POST',

  handle(request) {
    return answer(() => runtime.pool.cancel(request.getParam('id'), `tab:${request.get('tab')}`))
  },
})
