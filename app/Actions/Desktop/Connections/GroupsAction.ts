import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import ConnectionGroup from '../../../Models/Desktop/ConnectionGroup'
import { answer } from '../../../QueryBird/answer'
import { BADGE_COLORS } from '../../../QueryBird/connection'
import { EngineFailure } from '../../../QueryBird/engines/errors'

export default new Action({
  name: 'Manage connection groups',
  description: 'Creates, renames or deletes a connection group.',
  method: 'POST',

  handle(request) {
    return answer(() => {
      const op = String(request.get('op') ?? 'save')
      if (op === 'assign') {
        const connectionId = String(request.get('connectionId') ?? '')
        const connection = Connection.where('uuid', connectionId).first()
        if (!connection)
          throw new EngineFailure({ message: 'Connection no longer exists.', code: 'NOT_FOUND' })
        const rawGroup = request.get('groupId')
        const groupId = rawGroup === null || rawGroup === '' || rawGroup === undefined ? null : Number(rawGroup)
        if (groupId !== null && !ConnectionGroup.find(groupId))
          throw new EngineFailure({ message: 'Connection group no longer exists.', code: 'NOT_FOUND' })
        Connection.where('id', connection.id).update({ connection_group_id: groupId } as never)
        return { ok: true }
      }
      if (op === 'delete') {
        const uuid = String(request.get('uuid') ?? '')
        const group = ConnectionGroup.where('uuid', uuid).first()
        if (!group)
          throw new EngineFailure({ message: 'Connection group no longer exists.', code: 'NOT_FOUND' })
        Connection.where('connection_group_id', group.id).update({ connection_group_id: null } as never)
        ConnectionGroup.where('id', group.id).delete()
        return { ok: true }
      }

      const name = String(request.get('name') ?? '').trim()
      if (!name)
        throw new EngineFailure({ message: 'Group name is required.', code: 'INCOMPLETE' })
      const color = BADGE_COLORS.find(c => c === request.get('color')) ?? null
      const uuid = typeof request.get('uuid') === 'string' && String(request.get('uuid')).trim() ? String(request.get('uuid')).trim() : null
      if (uuid) {
        const existing = ConnectionGroup.where('uuid', uuid).first()
        if (!existing)
          throw new EngineFailure({ message: 'Connection group no longer exists.', code: 'NOT_FOUND' })
        ConnectionGroup.where('id', existing.id).update({ name, color } as never)
        return { group: ConnectionGroup.find(existing.id)!.toJSON() }
      }

      const created = ConnectionGroup.create({ name, color, position: ConnectionGroup.count() } as never)
      return { group: created.toJSON() }
    })
  },
})
