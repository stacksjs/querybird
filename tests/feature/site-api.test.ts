import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { licensing } from '@stacksjs/commerce'
import { generateLicenseSigningKeypair } from '@stacksjs/commerce/licensing/token'
import { useRefreshDatabase } from '@stacksjs/testing/database'
import { describe, expect, test } from 'bun:test'
import CheckoutAction from '../../app/Actions/Site/CheckoutAction'
import CheckoutLicenseAction from '../../app/Actions/Site/CheckoutLicenseAction'
import EngineRequestAction from '../../app/Actions/Site/EngineRequestAction'
import PlansAction from '../../app/Actions/Site/PlansAction'
import EngineRequest from '../../app/Models/Site/EngineRequest'
import { activateLicenseKey, currentDeviceHash, getLicenseStatus } from '../../app/QueryBird/licensing'
import { DOWNLOAD_ARTIFACTS, DOWNLOAD_CHECKSUMS_URL, DOWNLOAD_VERSION } from '../../resources/data/changelog'

useRefreshDatabase({ auth: false })

function mockRequest(fields: Record<string, unknown>) {
  return {
    get(key: string) {
      return fields[key]
    },
  } as never
}

describe('Site public API actions', () => {
  test('PlansAction returns public plans in integer minor units (cents)', async () => {
    const res = await PlansAction.handle(mockRequest({}))
    expect(res.status).toBe(200)
    const body = await res.json() as { plans: Array<{ id: string, priceCents: number }> }
    expect(body.plans.map(p => p.id)).toEqual(['free', 'standard', 'lifetime'])
    for (const plan of body.plans) {
      expect(Number.isInteger(plan.priceCents)).toBe(true)
    }
    expect(body.plans.find(p => p.id === 'standard')?.priceCents).toBe(3900)
    expect(body.plans.find(p => p.id === 'lifetime')?.priceCents).toBe(14900)
  })

  test('EngineRequestAction rejects short engine names and invalid emails with 422', async () => {
    const badEngine = await EngineRequestAction.handle(mockRequest({ engine: 'a', email: 'dev@example.com' }))
    expect(badEngine.status).toBe(422)

    const badEmail = await EngineRequestAction.handle(mockRequest({ engine: 'clickhouse', email: 'not-an-email' }))
    expect(badEmail.status).toBe(422)
  })

  test('EngineRequestAction creates and deduplicates requests per email and engine', async () => {
    const first = await EngineRequestAction.handle(mockRequest({
      engine: '  ClickHouse  ',
      email: '  Dev@Example.COM ',
      note: 'Analytics cluster',
    }))
    expect(first.status).toBe(201)
    const firstBody = await first.json() as { request: { id: number, engine: string, email: string, note: string | null }, duplicate: boolean }
    expect(firstBody.duplicate).toBe(false)
    expect(firstBody.request.engine).toBe('clickhouse')
    expect(firstBody.request.email).toBe('dev@example.com')
    expect(firstBody.request.note).toBe('Analytics cluster')

    const second = await EngineRequestAction.handle(mockRequest({
      engine: 'clickhouse',
      email: 'dev@example.com',
      note: 'Updated note for ClickHouse',
    }))
    expect(second.status).toBe(200)
    const secondBody = await second.json() as { request: { id: number, note: string | null }, duplicate: boolean }
    expect(secondBody.duplicate).toBe(true)
    expect(secondBody.request.id).toBe(firstBody.request.id)
    expect(secondBody.request.note).toBe('Updated note for ClickHouse')

    const rows = EngineRequest.where('email', 'dev@example.com').where('engine', 'clickhouse').get()
    expect(rows.length).toBe(1)
  })

  test('marketing site views have zero em-dashes and valid versioned download artifact links', () => {
    expect(DOWNLOAD_ARTIFACTS.length).toBeGreaterThanOrEqual(3)
    expect(DOWNLOAD_CHECKSUMS_URL).toContain(`/v${DOWNLOAD_VERSION}/checksums.txt`)
    for (const item of DOWNLOAD_ARTIFACTS) {
      expect(item.filename).toContain(DOWNLOAD_VERSION)
      expect(item.url).toBe(`https://github.com/stacksjs/querybird/releases/download/v${DOWNLOAD_VERSION}/${item.filename}`)
    }

    const walk = (dir: string): string[] => {
      const out: string[] = []
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory())
          out.push(...walk(full))
        else if (full.endsWith('.stx'))
          out.push(full)
      }
      return out
    }
    const viewsDir = join(process.cwd(), 'resources/views')
    const offenders: string[] = []
    for (const file of walk(viewsDir)) {
      const content = readFileSync(file, 'utf8')
      if (content.includes('\u2014') || /\s\u2013\s/.test(content))
        offenders.push(file)
    }
    expect(offenders).toEqual([])
  })

  test('CheckoutAction validates plan/email and returns 503 when payment driver is unconfigured', async () => {
    const badPlan = await CheckoutAction.handle(mockRequest({ plan: 'free' }))
    expect(badPlan.status).toBe(422)

    const badEmail = await CheckoutAction.handle(mockRequest({ plan: 'standard', email: 'bad-email' }))
    expect(badEmail.status).toBe(422)

    const prevStripe = process.env.STRIPE_SECRET_KEY
    delete process.env.STRIPE_SECRET_KEY
    try {
      const unconfigured = await CheckoutAction.handle(mockRequest({ plan: 'standard', email: 'buyer@example.com' }))
      expect(unconfigured.status).toBe(503)
    }
    finally {
      if (prevStripe !== undefined)
        process.env.STRIPE_SECRET_KEY = prevStripe
    }
  })

  test('End-to-end payment webhook -> license issuance -> CheckoutLicenseAction -> Ed25519 desktop activation', async () => {
    const badRef = await CheckoutLicenseAction.handle(mockRequest({ purchase: 'not-a-purchase-ref' }))
    expect(badRef.status).toBe(400)

    const reference = licensing.licensePurchaseReference({ tier: 'lifetime' })
    const before = await CheckoutLicenseAction.handle(mockRequest({ purchase: reference }))
    expect(before.status).toBe(200)
    expect(await before.json()).toEqual({ ready: false })

    // Simulate Stripe checkout.session.completed webhook reaching licensing.handleLicensePaymentEvent
    const issued = await licensing.handleLicensePaymentEvent({
      provider: 'stripe',
      id: 'evt_test_qb_1',
      type: 'checkout.completed',
      providerType: 'checkout.session.completed',
      reference: 'pi_test_qb_1',
      merchantReference: reference,
      amount: { amount: 14900, currency: 'usd' },
      reason: null,
      raw: {
        data: {
          object: {
            payment_status: 'paid',
            customer_details: { email: 'chris@example.com' },
          },
        },
      },
    })
    expect(issued.action).toBe('issued')
    expect(issued.license?.tier).toBe('lifetime')

    // Post-checkout /api/checkout/license returns the key and sets Lifetime's 4-device limit
    const after = await CheckoutLicenseAction.handle(mockRequest({ purchase: reference }))
    expect(after.status).toBe(200)
    const afterBody = await after.json() as { ready: boolean, license: { key: string, tier: string, maxDevices: number, email: string } }
    expect(afterBody.ready).toBe(true)
    expect(afterBody.license.key).toMatch(/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){4}$/)
    expect(afterBody.license.tier).toBe('lifetime')
    expect(afterBody.license.maxDevices).toBe(4)
    expect(afterBody.license.email).toBe('chris@example.com')

    // Activate on desktop with real Ed25519 token issued by Stacks licensing service
    const kp = generateLicenseSigningKeypair('qb-e2e-2026')
    const activation = await licensing.activateLicense({
      key: afterBody.license.key,
      deviceHash: currentDeviceHash(),
      deviceName: 'Chris MacBook Pro',
      platform: 'darwin',
      appVersion: '0.1.1',
    }, { signingKey: { privateKey: kp.privateKey, keyId: kp.keyId } })
    expect(activation.ok).toBe(true)
    if (!activation.ok)
      throw new Error('Expected activation to succeed')

    const prevPubMap = process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS
    process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS = JSON.stringify({ [kp.keyId]: kp.publicKey })
    try {
      const mem = new Map<string, string>()
      const secrets = {
        get: async (name: string) => mem.get(name) ?? null,
        set: async (name: string, val: string) => { mem.set(name, val) },
        delete: async (name: string) => { mem.delete(name) },
      }
      const status = await activateLicenseKey(afterBody.license.key, {
        verifyOnline: true,
        fetcher: (async () => new Response(JSON.stringify(activation), { status: 200 })) as typeof fetch,
      }, secrets)
      expect(status.active).toBe(true)
      expect(status.plan).toBe('lifetime')
      expect(status.verifiedSignature).toBe(true)

      const offlineStatus = await getLicenseStatus(secrets)
      expect(offlineStatus.active).toBe(true)
      expect(offlineStatus.plan).toBe('lifetime')
      expect(offlineStatus.verifiedSignature).toBe(true)
    }
    finally {
      if (prevPubMap === undefined)
        delete process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS
      else
        process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS = prevPubMap
    }
  })
})
