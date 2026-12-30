import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { billingPlans, getLicenseStatus } from '../../../QueryBird/licensing'

export default new Action({
  name: 'Show license status',
  description: 'Returns the active QueryBird license status and available plans.',
  method: 'GET',

  handle() {
    return answer(async () => ({
      license: await getLicenseStatus(),
      plans: billingPlans(),
    }))
  },
})
