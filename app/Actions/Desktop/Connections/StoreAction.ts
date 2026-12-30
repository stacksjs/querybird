import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import { saveConnection } from '../../../QueryBird/connection-form'

export default new Action({
  name: 'Save connection',
  description: 'Adds a connection. Its password goes to the keychain, never to the database.',
  method: 'POST',

  async handle(request) {
    return response.json({ connection: await saveConnection(request.all()) }, 201)
  },
})
