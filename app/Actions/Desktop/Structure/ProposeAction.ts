import type { StructureProposal } from '../../../QueryBird/sql/structure'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { runtime } from '../../../QueryBird/runtime'
import { structureSql } from '../../../QueryBird/sql/structure'

export default new Action({
  name: 'Propose structure change',
  description: 'Builds reviewable DDL SQL for a table structure edit.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      const proposal = request.get('proposal') as StructureProposal
      const sql = structureSql(proposal, runtime.pool.about(id)!.dialect)
      return {
        sql,
        environment: connection.environment,
        accessMode: connection.access_mode,
        requiresNameConfirm: connection.environment === 'production',
        connectionName: connection.name,
      }
    })
  },
})
