import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import SshProfile from '../../../Models/Desktop/SshProfile'

export default new Action({
  name: 'List SSH profiles',
  description: 'Lists saved SSH tunnel profiles without exposing secrets.',
  method: 'GET',

  handle() {
    return response.json({
      profiles: SshProfile.orderBy('name').get().map(row => row.toJSON()),
    })
  },
})
