import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import Connection from '../../../Models/Desktop/Connection'

export default new Action({
  name: 'Connections',
  description: 'Every saved connection, in sidebar order.',
  method: 'GET',

  handle() {
    return response.json({ connections: Connection.orderBy('position').get().map(row => row.toJSON()) })
  },
})
