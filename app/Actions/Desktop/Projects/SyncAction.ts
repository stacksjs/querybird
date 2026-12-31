import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { syncDiscoveredStacksConnections } from '../../../QueryBird/stacks/sync'

export default new Action({
  name: 'Sync Stacks projects',
  description: 'Scans the machine for Stacks apps and safely registers any missing database connections.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const force = Boolean(request.get('force'))
      return await syncDiscoveredStacksConnections({ force })
    })
  },
})
