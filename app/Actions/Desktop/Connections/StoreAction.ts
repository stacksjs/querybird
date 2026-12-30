import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { saveConnection } from '../../../QueryBird/connection-form'

export default new Action({
  name: 'Save connection',
  description: 'Adds a connection. Its password goes to the keychain, never to the database.',
  method: 'POST',

  handle(request) {
    return answer(async () => ({ connection: await saveConnection(request.all()) }), 201)
  },
})
