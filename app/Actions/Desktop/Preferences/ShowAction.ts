import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { readPreferences } from '../../../QueryBird/preferences'

export default new Action({
  name: 'Preferences',
  description: 'What was chosen in Settings.',
  method: 'GET',

  handle() {
    return answer(async () => ({ preferences: await readPreferences() }))
  },
})
