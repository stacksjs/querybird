import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { sqlToStacksCode } from '../../../QueryBird/sql/to-stacks'
import { readProjectModels } from '../../../QueryBird/stacks/models'

export default new Action({
  name: 'Convert SQL to Stacks code',
  description: 'Converts a SQL statement into Stacks Model or db query-builder code.',
  method: 'POST',

  handle(request) {
    return answer(() => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      const models = project?.path ? readProjectModels(project.path) : []
      const sql = String(request.get('sql') ?? '')
      return sqlToStacksCode(sql, models)
    })
  },
})
