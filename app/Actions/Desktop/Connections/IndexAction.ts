import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import Connection from '../../../Models/Desktop/Connection'
import ConnectionGroup from '../../../Models/Desktop/ConnectionGroup'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Connections',
  description: 'Every saved connection and group, in sidebar order.',
  method: 'GET',

  handle() {
    return response.json({
      connections: Connection.orderBy('position').get().map(row => ({ ...row.toJSON(), open: Boolean(runtime.pool.about(row.uuid!)) })),
      groups: ConnectionGroup.orderBy('position').get().map(row => row.toJSON()),
    })
  },
})
