import { Action } from '@stacksjs/actions'
import { isAbsolute } from 'node:path'
import QueryRun from '../../../Models/Desktop/QueryRun'
import Transfer from '../../../Models/Desktop/Transfer'
import { answer } from '../../../QueryBird/answer'
import { findConnection, targetOf } from '../../../QueryBird/connections'
import { restoreDatabase } from '../../../QueryBird/engines/backup'
import { detailOf, EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Restore database',
  description: 'Restores a SQLite backup or SQL dump into a writable connection.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so it cannot be restored.', code: 'READ_ONLY' })
      if (connection.environment === 'production' && String(request.get('confirmName') ?? '').trim() !== connection.name)
        throw new EngineFailure({ message: `Type "${connection.name}" to confirm restoring into production.`, code: 'CONFIRM_PRODUCTION' })

      const path = String(request.get('path') ?? '').trim()
      if (!isAbsolute(path))
        throw new EngineFailure({ message: 'Choose a backup file to restore.', code: 'INCOMPLETE' })

      const target = await targetOf(connection)
      const format = path.toLowerCase().endsWith('.sql') ? 'sql' : 'sqlite'
      const transfer = Transfer.create({
        kind: 'restore',
        format,
        path,
        status: 'running',
        progress: 0,
        rowsDone: 0,
        rowsFailed: 0,
        connection_id: connection.id,
      } as never)

      // Close open SQLite worker handles before replacing the database file.
      if (target.engine === 'sqlite')
        await runtime.pool.closeAndWait(id)

      const startedAt = new Date().toISOString()
      try {
        const result = await restoreDatabase(target, path)
        Transfer.where('id', transfer.id).update({ status: 'completed', progress: 100 } as never)
        QueryRun.create({ body: `RESTORE ${format.toUpperCase()} FROM ${path}`, status: 'ok', source: 'import', durationMs: Math.round(result.ms), startedAt, connection_id: connection.id } as never)
        return { transfer: Transfer.find(transfer.id)!.toJSON(), ms: result.ms }
      }
      catch (error) {
        const detail = detailOf(error)
        Transfer.where('id', transfer.id).update({ status: 'failed', error_message: detail.message.slice(0, 4000) } as never)
        QueryRun.create({ body: `RESTORE ${format.toUpperCase()}`, status: 'failed', source: 'import', durationMs: 0, errorMessage: detail.message.slice(0, 4000), startedAt, connection_id: connection.id } as never)
        throw error
      }
    })
  },
})
