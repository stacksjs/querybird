import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Edit row through model',
  description: 'Updates a record via Model.update() in tinker so validation, hooks, encryption and audit run.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so model updates are disabled.', code: 'READ_ONLY' })

      const modelName = String(request.get('modelName') ?? '').trim()
      const primaryKey = String(request.get('primaryKey') ?? 'id').trim()
      const recordId = request.get('recordId') as string | number | undefined
      const changes = request.get('changes') as Record<string, unknown> | undefined
      if (!modelName || recordId === undefined || !changes || typeof changes !== 'object')
        throw new EngineFailure({ message: 'Model name, record ID and changes are required.', code: 'INCOMPLETE' })

      return runtime.tinker.updateThroughModel({
        projectPath: project.path,
        modelName,
        primaryKey,
        id: recordId,
        changes,
        readOnly: false,
      })
    })
  },
})
