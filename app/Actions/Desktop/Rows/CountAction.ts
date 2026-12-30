import type { PageRequest } from '../../../QueryBird/sql/select'
import type { RunEvent } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { COUNT } from '../../../QueryBird/engines/protocol'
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
      const sql = browseSql(dialect => countSql(request.all() as unknown as PageRequest, dialect), runtime.pool.about(id)!.dialect)
      const events: RunEvent[] = []
      const timer = setTimeout(() => void runtime.pool.cancel(id, COUNT).catch(() => {}), PATIENCE)
      try {
        await runtime.pool.run(id, { lane: COUNT, sql, limit: null }, event => events.push(event))
      }
      catch (error) {
        if (!(error instanceof EngineFailure) || !error.detail.cancelled)
          throw error
      }
      finally {
        clearTimeout(timer)
      }
      const rows = events.find(event => event.t === 'rows')
      const failed = events.find(event => event.t === 'error')
      if (failed && !failed.cancelled)
        throw new EngineFailure(failed)
      return { count: rows ? rows.rows[0]![0] : null }
    })
  },
})
