import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Close a query tab',
  description: 'Ends a tab\'s conversation with the database. A transaction it left open is rolled back.',
  method: 'POST',

  handle(request) {
    return answer(() => runtime.pool.closeLane(request.getParam('id'), `tab:${request.get('tab')}`))
  },
})
