import type { Secrets } from './secrets'
import { hashDeviceId, OFFLINE_GRACE_DAYS, RECHECK_DAYS, verifyToken } from '@stacksjs/commerce/licensing/client'
import type { LicensePublicKeys } from '@stacksjs/commerce/licensing/client'
import { hostname } from 'node:os'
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
const KEY_FORMAT = /^QB(?:PRO|LIFE)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/
const DAY_MS = 24 * 60 * 60 * 1000

function configuredPublicKeys(): LicensePublicKeys {
  const pub = process.env.QUERYBIRD_LICENSE_PUBLIC_KEY?.trim()
  return pub ? { v1: pub } : {}
}

export function currentDeviceHash(): string {
  return hashDeviceId(`${hostname()}:${process.platform}:${process.arch}`)
}

export function validateLicenseKeyFormat(rawKey: string): { plan: 'standard' | 'lifetime', normalized: string } | null {
  const normalized = rawKey.trim().toUpperCase()
  if (!KEY_FORMAT.test(normalized))
    return null
  return {
    plan: normalized.startsWith('QBLIFE-') ? 'lifetime' : 'standard',
    normalized,
  }
}

const LICENSE_CACHE = new WeakMap<Secrets, { key: string, status: LicenseStatus, expiresAt: number }>()
const LICENSE_CACHE_TTL_MS = 5 * 60_000

export async function getLicenseStatus(secrets: Secrets = runtime.secrets): Promise<LicenseStatus> {
  const useCache = secrets === runtime.secrets
  const pubKey = process.env.QUERYBIRD_LICENSE_PUBLIC_KEY?.trim() ?? ''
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

  let meta: { expiresAt?: string | null, checkedAt?: string } = {}
  if (rawMeta) {
    try { meta = JSON.parse(rawMeta) as typeof meta }
    catch { /* ignore */ }
  }

  // Verify signed Ed25519 token when public keys & token are present.
  let verifiedSignature = false
  const publicKeys = configuredPublicKeys()
  if (token && Object.keys(publicKeys).length > 0) {
    try {
      const payload = verifyToken(token, publicKeys, deviceHash)
      verifiedSignature = true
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
    plan: active ? parsed.plan : 'free',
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

/** Allowed license verification endpoint derived strictly from config/address.ts (never client-controlled). */
export function licenseVerifyEndpoint(): string {
  return `${productionOrigin()}/api/licensing/activate`
}

export async function activateLicenseKey(
  rawKey: string,
  options?: string | { verifyOnline?: boolean, signedToken?: string, fetcher?: typeof fetch },
  secrets: Secrets = runtime.secrets,
): Promise<LicenseStatus> {
  const parsed = validateLicenseKeyFormat(rawKey)
  if (!parsed)
    throw new EngineFailure({ message: 'License key must look like QBPRO-XXXX-XXXX-XXXX or QBLIFE-XXXX-XXXX-XXXX.', code: 'INVALID_LICENSE' })

  const opts = typeof options === 'string' ? { verifyOnline: true } : (options ?? {})
  const deviceHash = currentDeviceHash()
  let expiresAt: string | null = parsed.plan === 'lifetime'
    ? null
    : new Date(Date.now() + 365 * DAY_MS).toISOString()
  let signedToken = opts.signedToken

  const publicKeys = configuredPublicKeys()
  if (signedToken && Object.keys(publicKeys).length > 0) {
    try {
      const payload = verifyToken(signedToken, publicKeys, deviceHash)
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
      : licenseVerifyEndpoint()
    const doFetch = opts.fetcher ?? fetch
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: JSON.stringify({ key: parsed.normalized, device: hostname(), deviceHash, platform: process.platform }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as { message?: string }
      throw new EngineFailure({ message: err.message || 'License server rejected this key.', code: 'LICENSE_REJECTED' })
    }
    const data = await res.json() as { expires_at?: string | null, token?: string }
    if (data.expires_at !== undefined)
      expiresAt = data.expires_at
    if (data.token) {
      if (Object.keys(publicKeys).length > 0)
        verifyToken(data.token, publicKeys, deviceHash)
      signedToken = data.token
    }
  }

  await Promise.all([
    secrets.set(LICENSE_SECRET, parsed.normalized),
    secrets.set(LICENSE_META_SECRET, JSON.stringify({
      expiresAt,
      checkedAt: new Date().toISOString(),
    })),
    signedToken ? secrets.set(LICENSE_TOKEN_SECRET, signedToken) : secrets.delete(LICENSE_TOKEN_SECRET),
  ])
  LICENSE_CACHE.delete(secrets)
  return getLicenseStatus(secrets)
}

export async function deactivateLicenseKey(secrets: Secrets = runtime.secrets): Promise<LicenseStatus> {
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
