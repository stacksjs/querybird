import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Kill server process',
  description: 'Cancels a running query on the database server by process ID.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so server queries cannot be stopped from here.', code: 'READ_ONLY' })
      await ensureOpen(connection)
      const pid = String(request.get('pid') ?? '').trim()
      return runtime.pool.request(id, BROWSE, 'killProcess', { pid })
    })
  },
})
