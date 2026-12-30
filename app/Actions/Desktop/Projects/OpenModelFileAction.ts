import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { readProjectModels } from '../../../QueryBird/stacks/models'
import { openFileInEditor } from '../../../QueryBird/stacks/project-ops'

export default new Action({
  name: 'Open model file',
  description: 'Opens the Stacks model TypeScript file in the developer editor.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })

      const target = String(request.get('table') ?? request.get('model') ?? '').trim().toLowerCase()
      const model = readProjectModels(project.path).find(m => m.table.toLowerCase() === target || m.name.toLowerCase() === target)
      if (!model)
        throw new EngineFailure({ message: `No model file found for "${target}".`, code: 'MODEL_NOT_FOUND' })

      return openFileInEditor(model.absoluteFile)
    })
  },
})
