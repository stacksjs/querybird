import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { readCatalogNow } from '../../../QueryBird/catalog'
import { findConnection } from '../../../QueryBird/connections'

export default new Action({
  name: 'Read the catalog',
  description: 'Reads the tables, views and routines from the database now.',
  method: 'GET',

  handle(request) {
    return answer(async () => ({ catalog: await readCatalogNow(findConnection(request.getParam('id'))) }))
  },
})
