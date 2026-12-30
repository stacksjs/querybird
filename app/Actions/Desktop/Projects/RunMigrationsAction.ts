import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { assertLocalProjectConnection, assertWriteAllowed, recordActionRun } from '../../../QueryBird/guard'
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

      assertLocalProjectConnection(connection, 'Running buddy migrate')
      const pretend = Boolean(request.get('pretend'))
      if (!pretend) {
        assertWriteAllowed(connection, {
          confirmed: request.get('confirmed') ?? true,
          confirmProduction: request.get('confirmProduction'),
        }, 'running migrations')
      }

      const args = pretend ? ['migrate', '--pretend'] : ['migrate', '--force']
      const started = performance.now()
      const res = await runBuddyCommand(project.path, args, 60_000)
      if (!pretend) {
        recordActionRun(connection, 'project', `buddy ${args.join(' ')}`, {
          ok: res.ok,
          durationMs: performance.now() - started,
          ...(res.ok ? {} : { errorMessage: res.stderr || res.stdout }),
        })
      }
      return { ok: res.ok, stdout: res.stdout, stderr: res.stderr, code: res.code }
    })
  },
})
