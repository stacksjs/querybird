import { Action } from '@stacksjs/actions'
import SavedQuery from '../../../Models/Desktop/SavedQuery'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { extractVariables } from '../../../QueryBird/sql/variables'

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
      const rawFolderId = request.get<number | string | null | undefined>('folderId')
      const folderId = rawFolderId === undefined ? undefined : (rawFolderId === null || rawFolderId === '' ? null : Number(rawFolderId) || null)
      const body = String(request.get('body') ?? '')
      const connection = request.get('connection') ? findConnection(String(request.get('connection'))) : undefined
      const dialect = connection?.engine === 'postgres' ? 'postgres' : connection?.engine === 'mysql' || connection?.engine === 'mariadb' ? 'mysql' : 'sqlite'
      const vars = extractVariables(body, dialect)
      const columns = {
        title,
        body,
        variables: JSON.stringify(vars),
        ...(favorite === undefined ? {} : { favorite: Boolean(favorite) }),
        ...(folderId === undefined ? {} : { query_folder_id: folderId }),
      }
      if (uuid) {
        const query = SavedQuery.where('uuid', uuid).first()
        if (!query)
          throw new EngineFailure({ message: 'This saved query no longer exists.', code: 'NOT_FOUND' })
        query.update(columns as never)
        return { query: SavedQuery.find(query.id)!.toJSON() }
      }
      return { query: SavedQuery.create({ ...columns, favorite: Boolean(favorite), ...(connection ? { connection_id: connection.id, engine: connection.engine } : {}) } as never).toJSON() }
    })
  },
})
