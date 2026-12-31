import type { SqliteMaintenanceOp } from '../../../QueryBird/engines/sqlite-maintenance'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runSqliteMaintenance } from '../../../QueryBird/engines/sqlite-maintenance'

const VALID_OPS = new Set<SqliteMaintenanceOp>(['status', 'integrity', 'analyze', 'checkpoint', 'vacuum'])

export default new Action({
  name: 'SQLite maintenance',
  description: 'Inspects SQLite file health and runs ANALYZE, WAL checkpoint, integrity check, or VACUUM.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      if (connection.engine !== 'sqlite' || !connection.file_path)
        throw new EngineFailure({ message: 'SQLite maintenance is only available on file-backed SQLite connections.', code: 'SQLITE_ONLY' })

      const body = request.all() as { op?: SqliteMaintenanceOp, confirmProductionName?: string }
      const op: SqliteMaintenanceOp = body.op && VALID_OPS.has(body.op) ? body.op : 'status'
      const mutating = op === 'analyze' || op === 'checkpoint' || op === 'vacuum'

      if (mutating && connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This SQLite connection is read-only. Unlock it in the toolbar first.', code: 'READONLY' })

      if (mutating && connection.environment === 'production' && body.confirmProductionName !== connection.name)
        throw new EngineFailure({ message: `Type "${connection.name}" to confirm running ${op.toUpperCase()} on this production SQLite database.`, code: 'CONFIRM_PRODUCTION' })

      return runSqliteMaintenance(String(connection.file_path), op, connection.access_mode === 'readonly')
    })
  },
})
