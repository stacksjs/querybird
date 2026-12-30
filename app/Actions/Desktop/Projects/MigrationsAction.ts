import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { inspectMigrations } from '../../../QueryBird/stacks/project-ops'

export default new Action({
  name: 'Project migrations',
  description: 'Lists applied, pending and attention migrations plus drift for a Stacks project.',
  method: 'GET',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })

      return inspectMigrations(project.path, async () => {
        const applied = new Set<string>()
        try {
          await ensureOpen(connection)
          await runtime.pool.run(id, { lane: BROWSE, sql: 'SELECT name FROM migrations', limit: 5000 }, (event) => {
            if (event.t === 'rows') {
              for (const row of event.rows) {
                if (typeof row[0] === 'string' && row[0])
                  applied.add(row[0])
              }
            }
          })
        }
        catch { /* migrations table may not exist yet */ }
        return applied
      })
    })
  },
})
