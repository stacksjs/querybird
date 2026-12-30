import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { pruneHistory } from '../../../QueryBird/history'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Open connection',
  description: 'Connects to the database.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      await ensureOpen(connection)
      Connection.where('id', connection.id).update({ last_opened_at: new Date().toISOString() } as never)
      queueMicrotask(() => {
        try { pruneHistory(connection) }
        catch { /* ignore background prune error */ }
      })
      return { about: runtime.pool.about(connection.uuid!) }
    })
  },
})
