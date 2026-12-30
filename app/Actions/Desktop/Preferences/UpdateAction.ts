import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { savePreferences } from '../../../QueryBird/preferences'

export default new Action({
  name: 'Change preferences',
  description: 'Changes the settings that are given and leaves the others.',
  method: 'PATCH',

  handle(request) {
    return answer(async () => ({ preferences: await savePreferences(request.all()) }))
  },
})
