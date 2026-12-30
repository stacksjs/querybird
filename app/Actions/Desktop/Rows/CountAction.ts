import type { PageRequest } from '../../../QueryBird/sql/select'
import type { RunEvent } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE, COUNT } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { browseSql } from '../../../QueryBird/sql/browse'
import { countSql } from '../../../QueryBird/sql/select'

/** Longer than this and the estimate is the better answer. */
const PATIENCE = 8000

export default new Action({
  name: 'Count rows',
  description: 'The exact number of rows that match, or nothing when counting would take too long.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      await ensureOpen(findConnection(id))
      const about = runtime.pool.about(id)!
      const page = request.all() as unknown as PageRequest
      const sql = page.where?.trim() ? browseSql(dialect => countSql(page, dialect), about.dialect) : countSql(page, about.dialect)
      // Unfiltered SQLite COUNT(*) uses a covering B-tree scan (~1ms) on the already-open BROWSE lane
      // instead of spawning a second 200ms child process; filtered counts keep their own cancellable lane.
      const unfiltered = !page.filters?.length && !page.where?.trim()
      const lane = (about.dialect === 'sqlite' && unfiltered) ? BROWSE : COUNT
      const events: RunEvent[] = []
      const timer = setTimeout(() => void runtime.pool.cancel(id, lane).catch(() => {}), PATIENCE)
      try {
        await runtime.pool.run(id, { lane, sql, limit: null }, event => events.push(event))
      }
      catch (error) {
        if (!(error instanceof EngineFailure) || !error.detail.cancelled)
          throw error
      }
      finally {
        clearTimeout(timer)
        if (lane === COUNT)
          runtime.pool.releaseEphemeralLane(id, COUNT)
      }
      const rows = events.find(event => event.t === 'rows')
      const failed = events.find(event => event.t === 'error')
      if (failed && !failed.cancelled)
        throw new EngineFailure(failed)
      return { count: rows ? rows.rows[0]![0] : null }
    })
  },
})
