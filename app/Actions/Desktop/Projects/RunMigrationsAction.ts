import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runBuddyCommand } from '../../../QueryBird/stacks/project-ops'

export default new Action({
  name: 'Run project migrations',
  description: 'Runs buddy migrate on the linked Stacks project.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so migrations cannot run.', code: 'READ_ONLY' })
      if (connection.environment === 'production' && request.get('confirmProduction') !== connection.name)
        throw new EngineFailure({ message: `Type "${connection.name}" to confirm running migrations on production.`, code: 'CONFIRM_PRODUCTION' })

      const pretend = Boolean(request.get('pretend'))
      const args = pretend ? ['migrate', '--pretend'] : ['migrate', '--force']
      const res = await runBuddyCommand(project.path, args, 60_000)
      return { ok: res.ok, stdout: res.stdout, stderr: res.stderr, code: res.code }
    })
  },
})
