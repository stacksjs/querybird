import { Action } from '@stacksjs/actions'
import { licensing } from '@stacksjs/commerce'
import { isPaymentDriverConfigured, paymentDriver } from '@stacksjs/payments'
import { response } from '@stacksjs/router'
import { PLANS } from '../../Billing/plans'

const PAID_PLAN_IDS = new Set(['standard', 'lifetime'])
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default new Action({
  name: 'Start QueryBird license checkout',
  description: 'Starts a hosted Stripe Checkout session for a QueryBird Pro or Lifetime license.',
  method: 'POST',

  async handle(request) {
    const planId = String(request.get('plan') ?? '').trim().toLowerCase()
    if (!PAID_PLAN_IDS.has(planId))
      return response.json({ error: 'Choose either the Pro (standard) or Lifetime plan.' }, 422)

    const plan = PLANS.find(item => item.id === planId)
    if (!plan || plan.priceCents <= 0)
      return response.json({ error: 'Selected plan is not available for purchase.' }, 422)

    const rawEmail = String(request.get('email') ?? '').trim().toLowerCase().slice(0, 254)
    if (rawEmail && !EMAIL_RE.test(rawEmail))
      return response.json({ error: 'Enter a valid email address, or leave it blank to enter it at checkout.' }, 422)

    if (!isPaymentDriverConfigured())
      return response.json({ error: 'Online checkout is not configured yet.' }, 503)

    const tier = plan.id as 'standard' | 'lifetime'
    const reference = licensing.licensePurchaseReference({ tier })
    const metadata: Record<string, string> = {
      plan: plan.id,
      ...(rawEmail ? { email: rawEmail } : {}),
    }

    try {
      const session = await paymentDriver().checkout(
        { id: reference, email: rawEmail || null },
        {
          mode: 'payment',
          currency: 'usd',
          lines: [{
            name: `QueryBird ${plan.name}`,
            unitAmount: plan.priceCents,
            quantity: 1,
            description: plan.summary,
          }],
          successUrl: `/account?purchase=${encodeURIComponent(reference)}`,
          cancelUrl: '/pricing',
          reference,
          metadata,
          allowPromotionCodes: true,
        },
      )

      return new Response(JSON.stringify({ url: session.url, reference }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      })
    }
    catch (error) {
      const detail = error instanceof Error ? error.message : 'Unable to start checkout session.'
      return response.json({ error: detail }, 502)
    }
  },
})
