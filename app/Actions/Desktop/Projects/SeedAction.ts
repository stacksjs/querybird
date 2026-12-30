import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { assertLocalProjectConnection, recordActionRun } from '../../../QueryBird/guard'
import { runBuddyCommand } from '../../../QueryBird/stacks/project-ops'

const SAFE_MODEL_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export default new Action({
  name: 'Run project seeder',
  description: 'Seeds realistic rows from model factories, never on production.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })
      if (connection.environment === 'production')
        throw new EngineFailure({ message: 'Factories and seeders are never allowed on production.', code: 'FORBIDDEN_PRODUCTION' })
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so seeding is disabled.', code: 'READ_ONLY' })

      assertLocalProjectConnection(connection, 'Running buddy seed')

      const rawOnly = typeof request.get('only') === 'string' ? String(request.get('only')).trim() : ''
      if (rawOnly && !SAFE_MODEL_NAME.test(rawOnly))
        throw new EngineFailure({ message: 'Seeder model name must contain only letters, digits and underscores.', code: 'INVALID_IDENTIFIER' })

      const only = rawOnly ? ['--only', rawOnly] : []
      const started = performance.now()
      const res = await runBuddyCommand(project.path, ['seed', '--json', ...only], 60_000)
      recordActionRun(connection, 'project', `buddy seed ${only.join(' ')}`.trim(), {
        ok: res.ok,
        durationMs: performance.now() - started,
        ...(res.ok ? {} : { errorMessage: res.stderr || res.stdout }),
      })
      return { ok: res.ok, stdout: res.stdout, stderr: res.stderr, code: res.code }
    })
  },
})
