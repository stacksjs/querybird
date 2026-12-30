import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import { PLANS } from '../../Billing/plans'

export default new Action({
  name: 'List QueryBird plans',
  description: 'Returns public QueryBird pricing plans in integer minor units (cents).',
  method: 'GET',

  handle() {
    const res = response.json({ plans: PLANS })
    res.headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
    return res
  },
})
