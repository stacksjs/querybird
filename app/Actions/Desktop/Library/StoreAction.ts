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
      const title = String(request.get('title') ?? '').trim()
      if (!title)
        throw new EngineFailure({ message: 'Give the query a name.', code: 'INCOMPLETE' })
      const favorite = request.get<boolean | undefined>('favorite')
      const columns = { title, body: String(request.get('body') ?? ''), ...(favorite === undefined ? {} : { favorite: Boolean(favorite) }) }
      if (uuid) {
        const query = SavedQuery.where('uuid', uuid).first()
        if (!query)
          throw new EngineFailure({ message: 'This saved query no longer exists.', code: 'NOT_FOUND' })
        query.update(columns as never)
        return { query: SavedQuery.find(query.id)!.toJSON() }
      }
      const connection = request.get('connection') ? findConnection(String(request.get('connection'))) : undefined
      return { query: SavedQuery.create({ ...columns, favorite: Boolean(favorite), ...(connection ? { connection_id: connection.id, engine: connection.engine } : {}) } as never).toJSON() }
    })
  },
})
