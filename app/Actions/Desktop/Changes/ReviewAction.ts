import type { StagedOperation } from '../../../QueryBird/sql/changes'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { runtime } from '../../../QueryBird/runtime'
import { changeScript } from '../../../QueryBird/sql/changes'

export default new Action({
  name: 'Review changes',
  description: 'Builds the exact transactional SQL for staged row edits without applying them.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      const operations = (request.get('operations') ?? []) as StagedOperation[]
      const dialect = runtime.pool.about(id)!.dialect
      const plan = changeScript(operations, dialect)
      return {
        ...plan,
        environment: connection.environment,
        accessMode: connection.access_mode,
        requiresNameConfirm: connection.environment === 'production',
        connectionName: connection.name,
      }
    })
  },
})
