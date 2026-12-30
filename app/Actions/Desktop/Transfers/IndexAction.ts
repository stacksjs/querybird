import { Action } from '@stacksjs/actions'
import Transfer from '../../../Models/Desktop/Transfer'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'

export default new Action({
  name: 'List transfers',
  description: 'Lists recent imports, exports and backups for a connection.',
  method: 'GET',

  handle(request) {
    return answer(() => {
      const connection = findConnection(request.getParam('id'))
      const transfers = Transfer.where('connection_id', connection.id).orderByDesc('id').limit(50).get().map(t => t.toJSON())
      return { transfers }
    })
  },
})
