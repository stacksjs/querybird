import type { Secrets } from './secrets'
import { hostname } from 'node:os'
import { PLANS } from '../Billing/plans'
import { EngineFailure } from './engines/errors'
import { runtime } from './runtime'

export interface LicenseStatus {
  active: boolean
  plan: 'free' | 'standard' | 'lifetime'
  keyPreview?: string
  deviceName: string
  expiresAt?: string | null
  checkedAt?: string
  offlineGrace: boolean
}

const LICENSE_SECRET = 'license.key'
const LICENSE_META_SECRET = 'license.meta'
const KEY_FORMAT = /^QB(?:PRO|LIFE)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/

export function validateLicenseKeyFormat(rawKey: string): { plan: 'standard' | 'lifetime', normalized: string } | null {
  const normalized = rawKey.trim().toUpperCase()
  if (!KEY_FORMAT.test(normalized))
    return null
  return {
    plan: normalized.startsWith('QBLIFE-') ? 'lifetime' : 'standard',
    normalized,
  }
}

export async function getLicenseStatus(secrets: Secrets = runtime.secrets): Promise<LicenseStatus> {
  const deviceName = hostname()
  const key = await secrets.get(LICENSE_SECRET)
  if (!key)
    return { active: false, plan: 'free', deviceName, offlineGrace: false }

  const parsed = validateLicenseKeyFormat(key)
  if (!parsed)
    return { active: false, plan: 'free', deviceName, offlineGrace: false }

  let meta: { expiresAt?: string | null, checkedAt?: string } = {}
  const rawMeta = await secrets.get(LICENSE_META_SECRET)
  if (rawMeta) {
    try { meta = JSON.parse(rawMeta) as typeof meta }
    catch { /* ignore */ }
  }

  const expired = Boolean(meta.expiresAt && new Date(meta.expiresAt).getTime() < Date.now())
  return {
    active: !expired,
    plan: expired ? 'free' : parsed.plan,
    keyPreview: `${parsed.normalized.slice(0, 11)}••••`,
    deviceName,
    expiresAt: meta.expiresAt ?? null,
    checkedAt: meta.checkedAt,
    offlineGrace: true,
  }
}

export async function activateLicenseKey(rawKey: string, verifyEndpoint?: string, secrets: Secrets = runtime.secrets): Promise<LicenseStatus> {
  const parsed = validateLicenseKeyFormat(rawKey)
  if (!parsed)
    throw new EngineFailure({ message: 'License key must look like QBPRO-XXXX-XXXX-XXXX or QBLIFE-XXXX-XXXX-XXXX.', code: 'INVALID_LICENSE' })

  let expiresAt: string | null = parsed.plan === 'lifetime'
    ? null
    : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()

  if (verifyEndpoint) {
    const res = await fetch(verifyEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: JSON.stringify({ key: parsed.normalized, device: hostname() }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as { message?: string }
      throw new EngineFailure({ message: err.message || 'License server rejected this key.', code: 'LICENSE_REJECTED' })
    }
    const data = await res.json() as { expires_at?: string | null }
    if (data.expires_at !== undefined)
      expiresAt = data.expires_at
  }

  await secrets.set(LICENSE_SECRET, parsed.normalized)
  await secrets.set(LICENSE_META_SECRET, JSON.stringify({
    expiresAt,
    checkedAt: new Date().toISOString(),
  }))
  return getLicenseStatus(secrets)
}

export async function deactivateLicenseKey(secrets: Secrets = runtime.secrets): Promise<LicenseStatus> {
  await secrets.delete(LICENSE_SECRET)
  await secrets.delete(LICENSE_META_SECRET)
  return getLicenseStatus(secrets)
}

export function billingPlans() {
  return PLANS
}
