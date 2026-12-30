import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import { consumeDeepLink } from '../../../QueryBird/deeplink'

export default new Action({
  name: 'Consume pending deep link',
  description: 'Returns and clears the next querybird:// deep link or opened SQLite file from launch/second-instance.',
  method: 'GET',

  handle() {
    return response.json({ target: consumeDeepLink() })
  },
})
