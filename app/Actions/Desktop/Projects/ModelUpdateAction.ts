import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { assertWriteAllowed, recordActionRun } from '../../../QueryBird/guard'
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

      const modelName = String(request.get('modelName') ?? '').trim()
      const primaryKey = String(request.get('primaryKey') ?? 'id').trim()
      const recordId = request.get('recordId') as string | number | undefined
      const changes = request.get('changes') as Record<string, unknown> | undefined
      if (!modelName || recordId === undefined || !changes || typeof changes !== 'object')
        throw new EngineFailure({ message: 'Model name, record ID and changes are required.', code: 'INCOMPLETE' })

      assertWriteAllowed(connection, {
        confirmed: request.get('confirmed'),
        confirmProduction: request.get('confirmProduction'),
      }, `updating ${modelName} #${recordId} through the model`)

      const label = `${modelName}.where(${JSON.stringify(primaryKey)}, ${JSON.stringify(recordId)}).update(${JSON.stringify(Object.keys(changes))})`
      const res = await runtime.tinker.updateThroughModel({
        projectPath: project.path,
        modelName,
        primaryKey,
        id: recordId,
        changes,
        readOnly: false,
      })
      recordActionRun(connection, 'project', label, {
        ok: res.ok,
        durationMs: res.durationMs,
        affectedRows: res.ok ? 1 : 0,
        ...(res.error ? { errorMessage: res.error } : {}),
      })
      return res
    })
  },
})
