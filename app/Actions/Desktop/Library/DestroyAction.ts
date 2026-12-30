import { Action } from '@stacksjs/actions'
import SavedQuery from '../../../Models/Desktop/SavedQuery'
import { answer } from '../../../QueryBird/answer'

export default new Action({
  name: 'Delete a saved query',
  description: 'Deletes a saved query.',
  method: 'DELETE',

  handle(request) {
    return answer(() => { SavedQuery.where('uuid', request.getParam('id')).delete() })
  },
})
