import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { targetOfForm } from '../../../QueryBird/connection-form'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Test connection',
  description: 'Connects with what is in the form, without saving it.',
  method: 'POST',

  handle(request) {
    return answer(async () => ({ about: await runtime.pool.test(await targetOfForm(request.all())) }))
  },
})
