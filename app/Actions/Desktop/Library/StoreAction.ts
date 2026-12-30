import { Action } from '@stacksjs/actions'
import SavedQuery from '../../../Models/Desktop/SavedQuery'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'

export default new Action({
  name: 'Save a query',
  description: 'Saves a query, or a new version of one.',
  method: 'POST',

  handle(request) {
    return answer(() => {
      const uuid = request.get<string | undefined>('id')
      const columns = { title: String(request.get('title') ?? '').trim(), body: String(request.get('body') ?? ''), favorite: Boolean(request.get('favorite')) }
      if (uuid) {
        const query = SavedQuery.where('uuid', uuid).first()
        if (!query)
          throw new EngineFailure({ message: 'This saved query no longer exists.', code: 'NOT_FOUND' })
        query.update(columns as never)
        return { query: SavedQuery.find(query.id)!.toJSON() }
      }
      const connection = request.get('connection') ? findConnection(String(request.get('connection'))) : undefined
      return { query: SavedQuery.create({ ...columns, ...(connection ? { connection_id: connection.id, engine: connection.engine } : {}) } as never).toJSON() }
    })
  },
})
