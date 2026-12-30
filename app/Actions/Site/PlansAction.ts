import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import { PLANS } from '../../Billing/plans'

export default new Action({
  name: 'List QueryBird plans',
  description: 'Returns public QueryBird pricing plans in integer minor units (cents).',
  method: 'GET',

  handle() {
    return response.json({ plans: PLANS })
  },
})
