import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Server users',
  description: 'Lists database roles and users.',
  method: 'GET',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      await ensureOpen(findConnection(id))
      return runtime.pool.request(id, BROWSE, 'users', {})
    })
  },
})
