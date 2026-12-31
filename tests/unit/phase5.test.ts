import { describe, expect, test } from 'bun:test'
import { generateLicenseSigningKeypair, signLicenseToken } from '@stacksjs/commerce/licensing/token'
import { formatPlanPrice, PLANS } from '../../app/Billing/plans'
import { askAssistant, buildSchemaContext, extractSqlProposals } from '../../app/QueryBird/ai/assistant'
import { activateLicenseKey, currentDeviceHash, deactivateLicenseKey, EMBEDDED_LICENSE_PUBLIC_KEYS, getLicenseStatus, licenseActivateEndpoint, recheckLicenseKey, validateLicenseKeyFormat } from '../../app/QueryBird/licensing'
import { detectsMaskedColumnAlias, generateMcpToken, handleMcpRpc, hashMcpToken } from '../../app/QueryBird/mcp/server'
import { normalizeOllamaUrl } from '../../app/QueryBird/preferences'

describe('Phase 5: AI Assistant, MCP Server, Licensing & Billing Plans', () => {
  test('Billing plans use integer cents and format cleanly', () => {
    const standard = PLANS.find(p => p.id === 'standard')!
    const lifetime = PLANS.find(p => p.id === 'lifetime')!
    expect(standard.priceCents).toBe(3900)
    expect(lifetime.priceCents).toBe(14900)
    expect(formatPlanPrice(0)).toBe('Free')
    expect(formatPlanPrice(3900)).toBe('$39')
    expect(formatPlanPrice(14900)).toBe('$149')
  })

  test('Rule 9 & Rule 6: AI defaults to schema-only, blocks when off, and flags every write for approval', async () => {
    const catalog = {
      dialect: 'sqlite' as const,
      version: '3.47.2',
      schema: 'main',
      schemas: ['main'],
      routines: [],
      tables: [{
        schema: 'main',
        name: 'orders',
        kind: 'table' as const,
        rows: 10,
        bytes: null,
        comment: null,
        primaryKey: ['id'],
        rowid: null,
        columns: [
          { name: 'id', type: 'INTEGER', nullable: false, default: null, primaryKey: true, generated: false, autoIncrement: true, options: null, comment: null },
          { name: 'payment_token', type: 'TEXT', nullable: true, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
        ],
        indexes: [],
        foreignKeys: [],
      }],
    }
    const models = [{
      name: 'Order',
      table: 'orders',
      primaryKey: 'id',
      file: 'app/Models/Order.ts',
      absoluteFile: '/tmp/Order.ts',
      source: 'app' as const,
      category: 'app' as const,
      attributes: [],
      maskedColumns: ['payment_token'],
      relationships: [],
      scopes: [],
      states: {},
      traits: {
        softDeletes: false, auditable: false, activityLog: false, uuid: false, timestamps: true,
        optimisticLocking: false, prunable: false, taggable: false, categorizable: false, commentable: false, likeable: false, belongsToTenant: false,
      },
    }]

    expect(() => buildSchemaContext(catalog, models, 'off')).toThrow(/turned off/)
    const ctx = buildSchemaContext(catalog, models, 'schema')
    expect(ctx).toContain('Structure only (no row data)')
    expect(ctx).toContain('payment_token:TEXT[MASKED]')

    const proposals = extractSqlProposals('```sql\nSELECT * FROM orders;\n```\n```sql\nDELETE FROM orders;\n```', 'sqlite')
    expect(proposals).toHaveLength(2)
    expect(proposals[0]!.isWrite).toBe(false)
    expect(proposals[0]!.requiresApproval).toBe(false)
    expect(proposals[1]!.isWrite).toBe(true)
    expect(proposals[1]!.requiresApproval).toBe(true)
    expect(proposals[1]!.warning).toContain('every row')

    const reply = await askAssistant({
      prompt: 'How many orders are there?',
      history: [],
      catalog,
      models,
      aiAccess: 'schema',
      provider: 'local',
    })
    expect(reply.visibility).toBe('schema')
    expect(reply.proposals[0]?.sql).toContain('COUNT(*)')
  })

  test('MCP token generation produces unique qb_mcp_ tokens and deterministic SHA-256 hashes', () => {
    const t1 = generateMcpToken()
    const t2 = generateMcpToken()
    expect(t1.plaintext.startsWith('qb_mcp_')).toBe(true)
    expect(t1.plaintext).not.toBe(t2.plaintext)
    expect(t1.tokenHash).toBe(hashMcpToken(t1.plaintext))
    expect(t1.tokenHash).toHaveLength(64)
  })

  test('License key validation, activation, and deactivation lifecycle', async () => {
    const mem = new Map<string, string>()
    const secrets = {
      get: async (name: string) => mem.get(name) ?? null,
      set: async (name: string, val: string) => { mem.set(name, val) },
      delete: async (name: string) => { mem.delete(name) },
    }
    expect(validateLicenseKeyFormat('bad-key')).toBeNull()
    expect(validateLicenseKeyFormat('qbpro-1234-abcd-5678')).toEqual({ plan: 'standard', normalized: 'QBPRO-1234-ABCD-5678' })
    expect(validateLicenseKeyFormat('QBLIFE-AAAA-BBBB-CCCC')).toEqual({ plan: 'lifetime', normalized: 'QBLIFE-AAAA-BBBB-CCCC' })
    expect(validateLicenseKeyFormat('ab23-cd45-ef67-gh89-jk23')).toEqual({ plan: 'standard', normalized: 'AB23-CD45-EF67-GH89-JK23' })
    expect(EMBEDDED_LICENSE_PUBLIC_KEYS['qb-2026']).toMatch(/^ed25519-public:/)

    const activated = await activateLicenseKey('QBPRO-1234-ABCD-5678', undefined, secrets)
    expect(activated.active).toBe(true)
    expect(activated.plan).toBe('standard')
    expect(activated.keyPreview).toContain('QBPRO-1234-')
    expect(activated.deviceHash.length).toBeGreaterThan(10)
    expect(activated.offlineGrace).toBe(true)

    const status = await getLicenseStatus(secrets)
    expect(status.active).toBe(true)

    // Expired offline grace window (31 days ago) deactivates Pro until rechecked
    mem.set('license.meta', JSON.stringify({
      expiresAt: null,
      checkedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
    }))
    const stale = await getLicenseStatus(secrets)
    expect(stale.active).toBe(false)
    expect(stale.graceExpired).toBe(true)

    const cleared = await deactivateLicenseKey(secrets)
    expect(cleared.active).toBe(false)
    expect(cleared.plan).toBe('free')

    // Online Stacks /licenses/* contract with real Ed25519 signed token verification
    expect(licenseActivateEndpoint()).toMatch(/\/licenses\/activate$/)
    const testKp = generateLicenseSigningKeypair('qb-test-2026')
    const prevPubMap = process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS
    process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS = JSON.stringify({ [testKp.keyId]: testKp.publicKey })
    try {
      const signedToken = signLicenseToken({
        licenseId: '01950000-0000-7000-8000-000000000001',
        tier: 'lifetime',
        updatesUntil: null,
        expiresAt: null,
        deviceHash: currentDeviceHash(),
      }, { privateKey: testKp.privateKey, keyId: testKp.keyId })

      let lastUrl = ''
      let lastBody: Record<string, unknown> = {}
      const okFetcher = (async (url: string | URL | Request, init?: RequestInit) => {
        lastUrl = String(url)
        lastBody = JSON.parse(String(init?.body ?? '{}'))
        return new Response(JSON.stringify({ ok: true, token: signedToken, license: { tier: 'lifetime', expiresAt: null } }), { status: 200 })
      }) as typeof fetch
      const online = await activateLicenseKey('AB23-CD45-EF67-GH89-JK23', { verifyOnline: true, fetcher: okFetcher }, secrets)
      expect(online.active).toBe(true)
      expect(online.plan).toBe('lifetime')
      expect(online.verifiedSignature).toBe(true)
      expect(lastUrl).toMatch(/\/licenses\/activate$/)
      expect(typeof lastBody.deviceName).toBe('string')
      expect(typeof lastBody.appVersion).toBe('string')

      const rechecked = await recheckLicenseKey({
        fetcher: (async () => new Response(JSON.stringify({ valid: true, token: signedToken, license: { tier: 'lifetime', expiresAt: null } }), { status: 200 })) as typeof fetch,
      }, secrets)
      expect(rechecked.active).toBe(true)
      expect(rechecked.verifiedSignature).toBe(true)

      const limitFetcher = (async () => new Response(JSON.stringify({
        ok: false,
        reason: 'device-limit',
        devices: [{ name: 'MacBook Pro', platform: 'darwin' }, { name: 'Studio', platform: 'darwin' }],
      }), { status: 409 })) as typeof fetch
      await expect(activateLicenseKey('QBPRO-9999-8888-7777', { verifyOnline: true, fetcher: limitFetcher }, secrets))
        .rejects.toThrow(/MacBook Pro, Studio/)

      let deactivatedUrl = ''
      await deactivateLicenseKey(secrets, {
        notifyOnline: true,
        fetcher: (async (url: string | URL | Request) => {
          deactivatedUrl = String(url)
          return new Response(JSON.stringify({ ok: true, released: true }), { status: 200 })
        }) as typeof fetch,
      })
      expect(deactivatedUrl).toMatch(/\/licenses\/deactivate$/)
    }
    finally {
      if (prevPubMap === undefined)
        delete process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS
      else
        process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS = prevPubMap
    }
  })

  test('MCP protocol handles notifications, ping, version negotiation and blocks Rule 10 alias bypasses', async () => {
    const fakeToken = { id: 1, uuid: 't1', permission: 'read', connection_ids: null, revoked_at: null } as never
    const init = await handleMcpRpc(fakeToken, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })
    expect((init?.result as { protocolVersion: string, capabilities: { resources: object } }).protocolVersion).toBe('2025-11-25')
    expect((init?.result as { capabilities: { resources: object } }).capabilities.resources).toBeDefined()

    const notif = await handleMcpRpc(fakeToken, { jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(notif).toBeNull()

    const pong = await handleMcpRpc(fakeToken, { jsonrpc: '2.0', id: 2, method: 'ping' })
    expect(pong).toEqual({ jsonrpc: '2.0', id: 2, result: {} })

    const masked = new Set(['payment_token'])
    expect(detectsMaskedColumnAlias('SELECT id, payment_token AS x FROM orders', masked)).toBe('payment_token')
    expect(detectsMaskedColumnAlias('SELECT SUBSTR(payment_token, 1, 8) FROM orders', masked)).toBe('payment_token')
    expect(detectsMaskedColumnAlias('SELECT id, payment_token FROM orders', masked)).toBeNull()

    // Loopback-only Ollama URL normalization blocks SSRF
    expect(normalizeOllamaUrl('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434')
    expect(normalizeOllamaUrl('http://localhost:11434')).toBe('http://localhost:11434')
    expect(normalizeOllamaUrl('http://169.254.169.254/latest/meta-data')).toBe('http://127.0.0.1:11434')
  })
})
