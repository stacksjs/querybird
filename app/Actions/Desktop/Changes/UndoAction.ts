import type { ColumnMeta, StagedOperation, StagedValue } from '../../../QueryBird/sql/changes'
import { Action } from '@stacksjs/actions'
import ChangeOperation from '../../../Models/Desktop/ChangeOperation'
import ChangeSet from '../../../Models/Desktop/ChangeSet'
import QueryRun from '../../../Models/Desktop/QueryRun'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'
import { invertOperations } from '../../../QueryBird/sql/changes'

export default new Action({
  name: 'Undo changes',
  description: 'Reverts a previously applied change set in one transaction and clears stored row values.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const changeSetUuid = request.getParam('changeSetId')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so changes cannot be undone.', code: 'READ_ONLY' })
      await ensureOpen(connection)

      const changeSet = ChangeSet.where('uuid', changeSetUuid).where('connection_id', connection.id).first()
      if (!changeSet || changeSet.status !== 'applied')
        throw new EngineFailure({ message: 'This change set is no longer available to undo.', code: 'NOT_FOUND' })

      const stored = ChangeOperation.where('change_set_id', changeSet.id).orderBy('position').get()
      const ops: StagedOperation[] = stored.map((row) => {
        const meta = row.row_key ? JSON.parse(String(row.row_key)) as { keyColumns: string[], columns: ColumnMeta[] } : { keyColumns: [], columns: [] }
        return {
          kind: row.kind,
          table: { schema: row.schema_name ?? null, name: row.table_name },
          keyColumns: meta.keyColumns,
          columns: meta.columns,
          before: row.before ? JSON.parse(String(row.before)) as Record<string, StagedValue> : undefined,
          after: row.after ? JSON.parse(String(row.after)) as Record<string, StagedValue> : undefined,
        }
      })

      const inverted = invertOperations(ops)
      const startedAt = new Date().toISOString()
      try {
        const result = await runtime.pool.request(id, 'edit', 'applyChanges', { lane: 'edit', operations: inverted })
        // Clear encrypted row payloads once the undo window closes.
        ChangeOperation.where('change_set_id', changeSet.id).update({ row_key: null, before: null, after: null } as never)
        ChangeSet.where('id', changeSet.id).update({ status: 'discarded' } as never)
        QueryRun.create({ body: result.sql, status: 'ok', source: 'grid', durationMs: Math.round(result.ms), affectedRows: result.applied, startedAt, connection_id: connection.id } as never)
        return { undone: result.applied, sql: result.sql, ms: result.ms }
      }
      finally {
        runtime.pool.releaseEphemeralLane(id, 'edit')
      }
    })
  },
})
