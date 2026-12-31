import { Action } from '@stacksjs/actions'
import { licensing } from '@stacksjs/commerce'
import { db } from '@stacksjs/database/runtime'
import { response } from '@stacksjs/router'
import { PLANS } from '../../Billing/plans'

const LIFETIME_DEVICES = PLANS.find(plan => plan.id === 'lifetime')?.devices ?? 4

export default new Action({
  name: 'Look up purchased license',
  description: 'Returns the license key issued for a completed Stripe checkout reference.',
  method: 'GET',

  async handle(request) {
    let purchase = String(request.get('purchase') ?? '').trim()
    if (!purchase && typeof request.url === 'string') {
      try {
        purchase = new URL(request.url, 'https://querybird.org').searchParams.get('purchase')?.trim() ?? ''
      }
      catch { /* ignore */ }
    }

    if (!purchase || !licensing.parseLicensePurchaseReference(purchase))
      return response.json({ error: 'Invalid purchase reference.' }, 400)

    const license = await licensing.findLicenseByPurchase(purchase)
    if (!license || (license.status !== 'active' && license.status !== 'unassigned')) {
      return new Response(JSON.stringify({ ready: false }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      })
    }

    let maxDevices = license.maxDevices
    if (license.tier === 'lifetime' && maxDevices < LIFETIME_DEVICES) {
      maxDevices = LIFETIME_DEVICES
      await db.updateTable('license_keys').set({ max_devices: LIFETIME_DEVICES }).where('id', '=', license.rowId).execute()
    }

    return new Response(JSON.stringify({
      ready: true,
      license: {
        key: license.key,
        tier: license.tier,
        maxDevices,
        updatesUntil: license.updatesUntil,
        expiresAt: license.expiresAt,
        email: license.email,
      },
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  },
})
