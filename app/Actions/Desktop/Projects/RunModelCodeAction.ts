import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Run Stacks model code',
  description: 'Runs model code in the project persistent buddy tinker session.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })

      const code = String(request.get('code') ?? '').trim()
      if (!code)
        throw new EngineFailure({ message: 'Provide model code to evaluate.', code: 'INCOMPLETE' })

      const readOnly = connection.access_mode === 'readonly' || Boolean(request.get('readOnly'))
      const sandbox = Boolean(request.get('sandbox'))
      return runtime.tinker.evaluate(project.path, code, { readOnly, sandbox })
    })
  },
})
