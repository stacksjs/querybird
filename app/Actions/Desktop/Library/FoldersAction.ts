import { Action } from '@stacksjs/actions'
import QueryFolder from '../../../Models/Desktop/QueryFolder'
import SavedQuery from '../../../Models/Desktop/SavedQuery'
import { answer } from '../../../QueryBird/answer'
import { EngineFailure } from '../../../QueryBird/engines/errors'

export default new Action({
  name: 'Manage query folders',
  description: 'Creates, renames or deletes a saved-query folder.',
  method: 'POST',

  handle(request) {
    return answer(() => {
      const op = String(request.get('op') ?? 'save')
      if (op === 'delete') {
        const uuid = String(request.get('uuid') ?? '')
        const folder = QueryFolder.where('uuid', uuid).first()
        if (!folder)
          throw new EngineFailure({ message: 'Query folder no longer exists.', code: 'NOT_FOUND' })
        SavedQuery.where('query_folder_id', folder.id).update({ query_folder_id: null } as never)
        QueryFolder.where('id', folder.id).delete()
        return { ok: true }
      }

      const name = String(request.get('name') ?? '').trim()
      if (!name)
        throw new EngineFailure({ message: 'Folder name is required.', code: 'INCOMPLETE' })
      const uuid = typeof request.get('uuid') === 'string' && String(request.get('uuid')).trim() ? String(request.get('uuid')).trim() : null
      if (uuid) {
        const existing = QueryFolder.where('uuid', uuid).first()
        if (!existing)
          throw new EngineFailure({ message: 'Query folder no longer exists.', code: 'NOT_FOUND' })
        QueryFolder.where('id', existing.id).update({ name } as never)
        return { folder: QueryFolder.find(existing.id)!.toJSON() }
      }

      const created = QueryFolder.create({ name, position: QueryFolder.count() } as never)
      return { folder: created.toJSON() }
    })
  },
})
