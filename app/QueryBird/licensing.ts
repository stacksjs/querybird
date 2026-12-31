import type { Secrets } from './secrets'
import { hashDeviceId, OFFLINE_GRACE_DAYS, RECHECK_DAYS, verifyToken } from '@stacksjs/commerce/licensing/client'
import type { LicensePublicKeys } from '@stacksjs/commerce/licensing/client'
import { hostname } from 'node:os'
import { version as APP_VERSION } from '../../package.json'
import { productionOrigin } from '../../config/address'
import { PLANS } from '../Billing/plans'
import { EngineFailure } from './engines/errors'
import { runtime } from './runtime'

export interface LicenseStatus {
  active: boolean
  plan: 'free' | 'standard' | 'lifetime'
  keyPreview?: string
  deviceName: string
  deviceHash: string
  expiresAt?: string | null
  checkedAt?: string
  offlineGrace: boolean
  graceExpired?: boolean
  needsRecheck?: boolean
  verifiedSignature?: boolean
}

const LICENSE_SECRET = 'license.key'
const LICENSE_META_SECRET = 'license.meta'
const LICENSE_TOKEN_SECRET = 'license.token'
const PREFIXED_KEY_FORMAT = /^QB(?:PRO|LIFE)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/
const STACKS_KEY_FORMAT = /^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){4}$/
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Trusted Ed25519 public keys baked into QueryBird builds for offline license
 * token verification. Add a new key id before rotating the server's private key.
 */
export const EMBEDDED_LICENSE_PUBLIC_KEYS: Readonly<LicensePublicKeys> = {
  'qb-2026': 'ed25519-public:MCowBQYDK2VwAyEAwzC567WkdW3cwtC3OBzrXwJT-J3Q05Gr-mt59-TjJlM',
}

function configuredPublicKeys(): LicensePublicKeys {
  const keys: LicensePublicKeys = { ...EMBEDDED_LICENSE_PUBLIC_KEYS }
  const rawMap = process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS?.trim()
  if (rawMap) {
    try {
      const parsed = JSON.parse(rawMap) as Record<string, unknown>
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim())
          keys[k] = v.trim()
      }
    }
    catch { /* ignore malformed override */ }
  }
  const pub = process.env.QUERYBIRD_LICENSE_PUBLIC_KEY?.trim()
  const keyId = process.env.QUERYBIRD_LICENSE_KEY_ID?.trim() || 'v1'
  if (pub)
    keys[keyId] = pub
  return keys
}

export function currentDeviceHash(): string {
  return hashDeviceId(`${hostname()}:${process.platform}:${process.arch}`)
}

export function validateLicenseKeyFormat(rawKey: string): { plan: 'standard' | 'lifetime', normalized: string } | null {
  const normalized = rawKey.trim().toUpperCase()
  if (PREFIXED_KEY_FORMAT.test(normalized)) {
    return {
      plan: normalized.startsWith('QBLIFE-') ? 'lifetime' : 'standard',
      normalized,
    }
  }
  if (STACKS_KEY_FORMAT.test(normalized)) {
    return {
      plan: 'standard',
      normalized,
    }
  }
  return null
}

function planFromTier(tier: unknown, fallback: 'standard' | 'lifetime'): 'standard' | 'lifetime' {
  if (tier === 'lifetime')
    return 'lifetime'
  if (tier === 'standard' || tier === 'team')
    return 'standard'
  return fallback
}

const LICENSE_CACHE = new WeakMap<Secrets, { key: string, status: LicenseStatus, expiresAt: number }>()
const LICENSE_CACHE_TTL_MS = 5 * 60_000

export async function getLicenseStatus(secrets: Secrets = runtime.secrets): Promise<LicenseStatus> {
  const useCache = secrets === runtime.secrets
  const pubKey = `${process.env.QUERYBIRD_LICENSE_PUBLIC_KEY?.trim() ?? ''}|${process.env.QUERYBIRD_LICENSE_PUBLIC_KEYS?.trim() ?? ''}`
  const now = Date.now()
  if (useCache) {
    const cached = LICENSE_CACHE.get(secrets)
    if (cached && cached.key === pubKey && cached.expiresAt > now)
      return cached.status
  }

  const deviceName = hostname()
  const deviceHash = currentDeviceHash()
  const [key, rawMeta, token] = await Promise.all([
    secrets.get(LICENSE_SECRET),
    secrets.get(LICENSE_META_SECRET),
    secrets.get(LICENSE_TOKEN_SECRET),
  ])

  const remember = (status: LicenseStatus): LicenseStatus => {
    if (useCache)
      LICENSE_CACHE.set(secrets, { key: pubKey, status, expiresAt: now + LICENSE_CACHE_TTL_MS })
    return status
  }

  if (!key)
    return remember({ active: false, plan: 'free', deviceName, deviceHash, offlineGrace: false })

  const parsed = validateLicenseKeyFormat(key)
  if (!parsed)
    return remember({ active: false, plan: 'free', deviceName, deviceHash, offlineGrace: false })

  let meta: { expiresAt?: string | null, checkedAt?: string, tier?: string } = {}
  if (rawMeta) {
    try { meta = JSON.parse(rawMeta) as typeof meta }
    catch { /* ignore */ }
  }

  // Verify signed Ed25519 token when public keys & token are present.
  let verifiedSignature = false
  let resolvedPlan = planFromTier(meta.tier, parsed.plan)
  const publicKeys = configuredPublicKeys()
  if (token && Object.keys(publicKeys).length > 0) {
    try {
      const payload = verifyToken(token, publicKeys, deviceHash)
      verifiedSignature = true
      resolvedPlan = planFromTier(payload.tier, resolvedPlan)
      if (payload.expiresAt !== undefined)
        meta.expiresAt = payload.expiresAt
    }
    catch {
      return remember({
        active: false,
        plan: 'free',
        keyPreview: `${parsed.normalized.slice(0, 11)}••••`,
        deviceName,
        deviceHash,
        expiresAt: meta.expiresAt ?? null,
        checkedAt: meta.checkedAt,
        offlineGrace: false,
        verifiedSignature: false,
      })
    }
  }

  const checkedMs = meta.checkedAt ? new Date(meta.checkedAt).getTime() : 0
  const ageMs = checkedMs > 0 ? Math.max(0, now - checkedMs) : Number.POSITIVE_INFINITY
  const graceExpired = checkedMs > 0 && ageMs > OFFLINE_GRACE_DAYS * DAY_MS
  const needsRecheck = checkedMs > 0 && ageMs > RECHECK_DAYS * DAY_MS
  const expired = Boolean(meta.expiresAt && new Date(meta.expiresAt).getTime() < now)
  const active = !expired && !graceExpired

  return remember({
    active,
    plan: active ? resolvedPlan : 'free',
    keyPreview: `${parsed.normalized.slice(0, 11)}••••`,
    deviceName,
    deviceHash,
    expiresAt: meta.expiresAt ?? null,
    checkedAt: meta.checkedAt,
    offlineGrace: !graceExpired,
    graceExpired,
    needsRecheck,
    verifiedSignature,
  })
}

/** Allowed license verification endpoints derived strictly from config/address.ts (never client-controlled). */
export function licenseActivateEndpoint(): string {
  return `${productionOrigin()}/licenses/activate`
}

export function licenseDeactivateEndpoint(): string {
  return `${productionOrigin()}/licenses/deactivate`
}

export function licenseCheckEndpoint(): string {
  return `${productionOrigin()}/licenses/check`
}

export const licenseVerifyEndpoint = licenseActivateEndpoint

export async function activateLicenseKey(
  rawKey: string,
  options?: string | { verifyOnline?: boolean, signedToken?: string, fetcher?: typeof fetch },
  secrets: Secrets = runtime.secrets,
): Promise<LicenseStatus> {
  const parsed = validateLicenseKeyFormat(rawKey)
  if (!parsed)
    throw new EngineFailure({ message: 'License key must look like XXXX-XXXX-XXXX-XXXX-XXXX or QBPRO-XXXX-XXXX-XXXX.', code: 'INVALID_LICENSE' })

  const opts = typeof options === 'string' ? { verifyOnline: true } : (options ?? {})
  const deviceHash = currentDeviceHash()
  let tier: 'standard' | 'lifetime' = parsed.plan
  let expiresAt: string | null = parsed.plan === 'lifetime'
    ? null
    : new Date(Date.now() + 365 * DAY_MS).toISOString()
  let signedToken = opts.signedToken

  const publicKeys = configuredPublicKeys()
  if (signedToken && Object.keys(publicKeys).length > 0) {
    try {
      const payload = verifyToken(signedToken, publicKeys, deviceHash)
      tier = planFromTier(payload.tier, tier)
      if (payload.expiresAt !== undefined)
        expiresAt = payload.expiresAt
    }
    catch (error) {
      throw new EngineFailure({ message: `Signed license token is invalid: ${(error as Error).message}`, code: 'INVALID_LICENSE' })
    }
  }

  if (opts.verifyOnline) {
    const endpoint = typeof options === 'string' && options.startsWith('http://127.0.0.1:')
      ? options
      : licenseActivateEndpoint()
    const doFetch = opts.fetcher ?? fetch
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: JSON.stringify({
        key: parsed.normalized,
        deviceHash,
        deviceName: hostname(),
        platform: process.platform,
        appVersion: APP_VERSION,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as {
        message?: string
        reason?: string
        devices?: Array<{ name?: string | null, platform?: string | null }>
      }
      if (res.status === 409 && err.reason === 'device-limit' && err.devices?.length) {
        const names = err.devices.map(d => d.name || d.platform || 'Unknown device').join(', ')
        throw new EngineFailure({
          message: `Device limit reached (${err.devices.length} active: ${names}). Deactivate a device in Settings -> License or querybird.org/account.`,
          code: 'DEVICE_LIMIT',
        })
      }
      throw new EngineFailure({ message: err.message || 'License server rejected this key.', code: 'LICENSE_REJECTED' })
    }
    const data = await res.json() as {
      expires_at?: string | null
      token?: string
      license?: { tier?: string, expiresAt?: string | null, updatesUntil?: string | null }
    }
    if (data.license?.tier)
      tier = planFromTier(data.license.tier, tier)
    if (data.license?.expiresAt !== undefined)
      expiresAt = data.license.expiresAt
    else if (data.expires_at !== undefined)
      expiresAt = data.expires_at
    if (data.token) {
      if (Object.keys(publicKeys).length > 0) {
        const payload = verifyToken(data.token, publicKeys, deviceHash)
        tier = planFromTier(payload.tier, tier)
      }
      signedToken = data.token
    }
  }

  await Promise.all([
    secrets.set(LICENSE_SECRET, parsed.normalized),
    secrets.set(LICENSE_META_SECRET, JSON.stringify({
      tier,
      expiresAt,
      checkedAt: new Date().toISOString(),
    })),
    signedToken ? secrets.set(LICENSE_TOKEN_SECRET, signedToken) : secrets.delete(LICENSE_TOKEN_SECRET),
  ])
  LICENSE_CACHE.delete(secrets)
  return getLicenseStatus(secrets)
}

export async function recheckLicenseKey(
  options: { fetcher?: typeof fetch, endpoint?: string } = {},
  secrets: Secrets = runtime.secrets,
): Promise<LicenseStatus> {
  const key = await secrets.get(LICENSE_SECRET)
  if (!key)
    return getLicenseStatus(secrets)
  const deviceHash = currentDeviceHash()
  const doFetch = options.fetcher ?? fetch
  const endpoint = options.endpoint?.startsWith('http://127.0.0.1:')
    ? options.endpoint
    : licenseCheckEndpoint()
  const res = await doFetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json' },
    body: JSON.stringify({ key, deviceHash, appVersion: APP_VERSION }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok)
    return getLicenseStatus(secrets)
  const data = await res.json() as {
    valid?: boolean
    reason?: string
    token?: string
    license?: { tier?: string, expiresAt?: string | null }
  }
  if (data.valid === false && ['revoked', 'refunded', 'released', 'not-found'].includes(String(data.reason ?? '')))
    return deactivateLicenseKey(secrets, { notifyOnline: false })
  if (data.valid) {
    const publicKeys = configuredPublicKeys()
    let tier = data.license?.tier
    if (data.token && Object.keys(publicKeys).length > 0) {
      const payload = verifyToken(data.token, publicKeys, deviceHash)
      tier = payload.tier
    }
    await Promise.all([
      secrets.set(LICENSE_META_SECRET, JSON.stringify({
        ...(tier ? { tier } : {}),
        expiresAt: data.license?.expiresAt ?? null,
        checkedAt: new Date().toISOString(),
      })),
      ...(data.token ? [secrets.set(LICENSE_TOKEN_SECRET, data.token)] : []),
    ])
    LICENSE_CACHE.delete(secrets)
  }
  return getLicenseStatus(secrets)
}

export async function deactivateLicenseKey(
  secrets: Secrets = runtime.secrets,
  options: { notifyOnline?: boolean, fetcher?: typeof fetch, endpoint?: string } = {},
): Promise<LicenseStatus> {
  if (options.notifyOnline) {
    const key = await secrets.get(LICENSE_SECRET).catch(() => null)
    if (key) {
      const doFetch = options.fetcher ?? fetch
      const endpoint = options.endpoint?.startsWith('http://127.0.0.1:')
        ? options.endpoint
        : licenseDeactivateEndpoint()
      await doFetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept': 'application/json' },
        body: JSON.stringify({ key, deviceHash: currentDeviceHash() }),
        signal: AbortSignal.timeout(5_000),
      }).catch(() => {})
    }
  }
  await Promise.all([
    secrets.delete(LICENSE_SECRET),
    secrets.delete(LICENSE_META_SECRET),
    secrets.delete(LICENSE_TOKEN_SECRET),
  ])
  LICENSE_CACHE.delete(secrets)
  return getLicenseStatus(secrets)
}

export function billingPlans() {
  return PLANS
}
