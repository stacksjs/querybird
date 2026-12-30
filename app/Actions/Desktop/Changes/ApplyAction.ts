import type { StagedOperation } from '../../../QueryBird/sql/changes'
import { Action } from '@stacksjs/actions'
import { transaction } from '@stacksjs/orm'
import ChangeOperation from '../../../Models/Desktop/ChangeOperation'
import ChangeSet from '../../../Models/Desktop/ChangeSet'
import QueryRun from '../../../Models/Desktop/QueryRun'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { detailOf, EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'
import { changeScript } from '../../../QueryBird/sql/changes'

export default new Action({
  name: 'Apply changes',
  description: 'Applies staged row edits in one transaction, persisting an encrypted change set for undo.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so changes cannot be applied.', code: 'READ_ONLY' })
      if (connection.environment === 'production' && String(request.get('confirmName') ?? '').trim() !== connection.name)
        throw new EngineFailure({ message: `Type "${connection.name}" to confirm applying changes on production.`, code: 'CONFIRM_PRODUCTION' })

      await ensureOpen(connection)
      const operations = (request.get('operations') ?? []) as StagedOperation[]
      if (!operations.length)
        return { changeSetId: null, applied: 0, sql: '', ms: 0 }

      const dialect = runtime.pool.about(id)!.dialect
      const plan = changeScript(operations, dialect)
      const changeSet = transaction(() => {
        const created = ChangeSet.create({ status: 'applying', sql: plan.sql, connection_id: connection.id } as never)
        for (let position = 0; position < operations.length; position++) {
          const op = operations[position]!
          ChangeOperation.create({
            kind: op.kind,
            schemaName: op.table.schema ?? undefined,
            tableName: op.table.name,
            rowKey: JSON.stringify({ keyColumns: op.keyColumns, columns: op.columns }),
            before: op.before ? JSON.stringify(op.before) : undefined,
            after: op.after ? JSON.stringify(op.after) : undefined,
            position,
            change_set_id: created.id,
          } as never)
        }
        return created
      })

      const startedAt = new Date().toISOString()
      try {
        const result = await runtime.pool.request(id, 'edit', 'applyChanges', { lane: 'edit', operations })
        transaction(() => {
          ChangeSet.where('id', changeSet.id).update({ status: 'applied', applied_at: new Date().toISOString() } as never)
          QueryRun.create({ body: result.sql, status: 'ok', source: 'grid', durationMs: Math.round(result.ms), affectedRows: result.applied, startedAt, connection_id: connection.id } as never)
        })
        return { changeSetId: changeSet.uuid, ...result }
      }
      catch (error) {
        const detail = detailOf(error)
        transaction(() => {
          ChangeSet.where('id', changeSet.id).update({ status: 'failed', error_message: detail.message.slice(0, 4000) } as never)
          QueryRun.create({ body: plan.sql, status: 'failed', source: 'grid', durationMs: 0, errorMessage: detail.message.slice(0, 4000), errorCode: detail.code?.slice(0, 40), startedAt, connection_id: connection.id } as never)
        })
        throw error
      }
      finally {
        runtime.pool.releaseEphemeralLane(id, 'edit')
      }
    })
  },
})
