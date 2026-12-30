import { Action } from '@stacksjs/actions'
import { PLANS } from '../../Billing/plans'

const PLANS_BODY = JSON.stringify({ plans: PLANS })
const PLANS_ETAG = `W/"${new Bun.CryptoHasher('sha256').update(PLANS_BODY).digest('hex').slice(0, 16)}"`
const PLANS_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=3600'

export default new Action({
  name: 'List QueryBird plans',
  description: 'Returns public QueryBird pricing plans in integer minor units (cents).',
  method: 'GET',

  handle(request) {
    const ifNoneMatch = request?.headers?.get?.('if-none-match')
    if (ifNoneMatch && ifNoneMatch.includes(PLANS_ETAG)) {
      return new Response(null, {
        status: 304,
        headers: {
          'ETag': PLANS_ETAG,
          'Cache-Control': PLANS_CACHE_CONTROL,
        },
      })
    }
    return new Response(PLANS_BODY, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'ETag': PLANS_ETAG,
        'Cache-Control': PLANS_CACHE_CONTROL,
      },
    })
  },
})
