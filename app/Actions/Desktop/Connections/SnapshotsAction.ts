import type { Catalog } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import CatalogSnapshot from '../../../Models/Desktop/CatalogSnapshot'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'

export default new Action({
  name: 'List schema snapshots',
  description: 'Lists remembered schema snapshots for a connection so past changes can be compared.',
  method: 'GET',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const rows = CatalogSnapshot.where('connection_id', connection.id).orderByDesc('id').get()
      const snapshots = rows.map((row) => {
        let tableCount = 0
        try {
          const parsed = JSON.parse(String(row.payload)) as Catalog
          tableCount = parsed.tables?.length ?? 0
        }
        catch { /* ignore malformed snapshot */ }
        return {
          id: row.id,
          hash: String(row.hash ?? '').slice(0, 12),
          takenAt: String(row.taken_at ?? ''),
          tableCount,
        }
      })
      return { snapshots }
    })
  },
})
