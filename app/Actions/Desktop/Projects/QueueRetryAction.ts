import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { assertLocalProjectConnection, assertWriteAllowed, recordActionRun } from '../../../QueryBird/guard'
import { runBuddyCommand } from '../../../QueryBird/stacks/project-ops'

const SAFE_JOB_ID = /^(?:all|[A-Za-z0-9_-]{1,64})$/

export default new Action({
  name: 'Retry failed queue job',
  description: 'Retries a failed Stacks queue job (or all failed jobs) via buddy queue:retry.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })

      const jobId = String(request.get('jobId') ?? 'all').trim()
      if (!SAFE_JOB_ID.test(jobId))
        throw new EngineFailure({ message: 'Job ID must be "all" or a valid job identifier.', code: 'INVALID_IDENTIFIER' })

      assertLocalProjectConnection(connection, 'Retrying queue jobs')
      assertWriteAllowed(connection, {
        confirmed: request.get('confirmed') ?? true,
        confirmProduction: request.get('confirmProduction'),
      }, `retrying failed job "${jobId}"`)

      const started = performance.now()
      const res = await runBuddyCommand(project.path, ['queue:retry', jobId], 30_000)
      recordActionRun(connection, 'project', `buddy queue:retry ${jobId}`, {
        ok: res.ok,
        durationMs: performance.now() - started,
        ...(res.ok ? {} : { errorMessage: res.stderr || res.stdout }),
      })
      return { ok: res.ok, stdout: res.stdout, stderr: res.stderr, code: res.code }
    })
  },
})
