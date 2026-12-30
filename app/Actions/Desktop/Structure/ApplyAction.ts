import type { StructureProposal } from '../../../QueryBird/sql/structure'
import { Action } from '@stacksjs/actions'
import QueryRun from '../../../Models/Desktop/QueryRun'
import { answer } from '../../../QueryBird/answer'
import { readCatalogNow } from '../../../QueryBird/catalog'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'
import { structureSql } from '../../../QueryBird/sql/structure'

export default new Action({
  name: 'Apply structure change',
  description: 'Runs a reviewed DDL change and refreshes the catalog.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so table structure cannot be changed.', code: 'READ_ONLY' })
      if (connection.environment === 'production' && String(request.get('confirmName') ?? '').trim() !== connection.name)
        throw new EngineFailure({ message: `Type "${connection.name}" to confirm changing structure on production.`, code: 'CONFIRM_PRODUCTION' })

      await ensureOpen(connection)
      const proposal = request.get('proposal') as StructureProposal
      const sql = structureSql(proposal, runtime.pool.about(id)!.dialect)
      const startedAt = new Date().toISOString()
      const started = performance.now()
      let errorDetail: { message: string, code?: string } | undefined
      try {
        await runtime.pool.run(id, { lane: 'edit', sql, limit: null }, (event) => {
          if (event.t === 'error')
            errorDetail = { message: event.message, code: event.code }
        })
      }
      finally {
        runtime.pool.releaseEphemeralLane(id, 'edit')
      }
      const ms = Math.round((performance.now() - started) * 10) / 10
      if (errorDetail) {
        QueryRun.create({ body: sql, status: 'failed', source: 'grid', durationMs: Math.round(ms), errorMessage: errorDetail.message.slice(0, 4000), errorCode: errorDetail.code?.slice(0, 40), startedAt, connection_id: connection.id } as never)
        throw new EngineFailure(errorDetail)
      }
      QueryRun.create({ body: sql, status: 'ok', source: 'grid', durationMs: Math.round(ms), startedAt, connection_id: connection.id } as never)
      const catalog = await readCatalogNow(connection)
      return { sql, ms, catalog }
    })
  },
})
