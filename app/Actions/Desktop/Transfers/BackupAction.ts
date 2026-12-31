import { Action } from '@stacksjs/actions'
import { isAbsolute } from 'node:path'
import QueryRun from '../../../Models/Desktop/QueryRun'
import Transfer from '../../../Models/Desktop/Transfer'
import { answer } from '../../../QueryBird/answer'
import { findConnection, targetOf } from '../../../QueryBird/connections'
import { backupDatabase } from '../../../QueryBird/engines/backup'
import { detailOf, EngineFailure } from '../../../QueryBird/engines/errors'

export default new Action({
  name: 'Backup database',
  description: 'Creates a SQLite snapshot or SQL dump backup of a connection.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const path = String(request.get('path') ?? '').trim()
      if (!isAbsolute(path))
        throw new EngineFailure({ message: 'Choose a destination file for the backup.', code: 'INCOMPLETE' })

      const target = await targetOf(connection)
      const format = target.engine === 'sqlite' && !path.toLowerCase().endsWith('.sql') ? 'sqlite' : 'sql'
      const transfer = Transfer.create({
        kind: 'backup',
        format,
        path,
        status: 'running',
        progress: 0,
        rowsDone: 0,
        rowsFailed: 0,
        connection_id: connection.id,
      } as never)

      const startedAt = new Date().toISOString()
      try {
        const result = await backupDatabase(target, path)
        Transfer.where('id', transfer.id).update({ status: 'completed', progress: 100 } as never)
        QueryRun.create({ body: `BACKUP ${format.toUpperCase()} TO ${path}`, status: 'ok', source: 'import', durationMs: Math.round(result.ms), startedAt, connection_id: connection.id } as never)
        return { transfer: Transfer.find(transfer.id)!.toJSON(), bytes: result.bytes, ms: result.ms, path }
      }
      catch (error) {
        const detail = detailOf(error)
        Transfer.where('id', transfer.id).update({ status: 'failed', error_message: detail.message.slice(0, 4000) } as never)
        QueryRun.create({ body: `BACKUP ${format.toUpperCase()}`, status: 'failed', source: 'import', durationMs: 0, errorMessage: detail.message.slice(0, 4000), startedAt, connection_id: connection.id } as never)
        throw error
      }
    })
  },
})
