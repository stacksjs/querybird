import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import QueryFolder from '../../../Models/Desktop/QueryFolder'
import SavedQuery from '../../../Models/Desktop/SavedQuery'

export default new Action({
  name: 'Saved queries',
  description: 'Every saved query and folder.',
  method: 'GET',

  handle() {
    return response.json({
      folders: QueryFolder.orderBy('position').get().map(row => row.toJSON()),
      queries: SavedQuery.orderBy('title').get().map(row => row.toJSON()),
    })
  },
})
