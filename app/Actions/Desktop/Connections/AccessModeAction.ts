import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import { answer } from '../../../QueryBird/answer'
import { ACCESS_MODES } from '../../../QueryBird/connection'
import { findConnection, targetOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Switch connection access mode',
  description: 'Switches readonly/confirm/full without tearing down tabs or staged edits; requires confirmation on production.',
  method: 'PATCH',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const nextMode = ACCESS_MODES.find(m => m === request.get('accessMode'))
      if (!nextMode)
        throw new EngineFailure({ message: 'Choose readonly, confirm or full access mode.', code: 'INVALID_MODE' })

      if (connection.environment === 'production' && nextMode !== 'readonly' && request.get('confirmProduction') !== connection.name) {
        throw new EngineFailure({
          message: `Type "${connection.name}" to unlock writes on production.`,
          code: 'CONFIRM_PRODUCTION',
        })
      }

      const wasReadOnly = connection.access_mode === 'readonly'
      const willBeReadOnly = nextMode === 'readonly'
      Connection.where('id', connection.id).update({ access_mode: nextMode } as never)
      const updated = findConnection(id)

      // Reopen the engine session only when crossing the read-only boundary so DB-level read-only enforcement matches.
      if (wasReadOnly !== willBeReadOnly && runtime.pool.about(id))
        await runtime.pool.open(id, await targetOf(updated))

      return { connection: updated.toJSON() }
    })
  },
})
