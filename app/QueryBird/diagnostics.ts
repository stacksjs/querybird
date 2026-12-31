import os from 'node:os'
import process from 'node:process'
import { version as APP_VERSION } from '../../package.json'
import Connection from '../Models/Desktop/Connection'
import QueryRun from '../Models/Desktop/QueryRun'
import { getLicenseStatus } from './licensing'
import { readPreferences } from './preferences'

export interface SanitizedDiagnostics {
  generatedAt: string
  app: {
    name: 'QueryBird'
    version: string
  }
  system: {
    platform: string
    arch: string
    osRelease: string
    bunVersion: string
    uptimeSeconds: number
    rssMb: number
  }
  connections: {
    total: number
    byEngine: Record<string, number>
    byEnvironment: Record<string, number>
  }
  preferences: {
    appearance: string
    rowHeight: number
    editorSize: number
    queryLimit: number
    prodRelockMinutes: number
    aiProvider: string
    mcpEnabled: boolean
  }
  license: {
    active: boolean
    plan: string
    offlineGrace: boolean
    verifiedSignature: boolean
  }
  recentErrors: Array<{
    at: string
    source: string
    code: string
  }>
}

/**
 * Produces a strictly sanitized diagnostics summary for support & bug reports.
 * Never includes passwords, tokens, hostnames, file paths, SQL bodies, or row data.
 */
export async function buildSanitizedDiagnostics(): Promise<SanitizedDiagnostics> {
  const conns = Connection.all()
  const byEngine: Record<string, number> = {}
  const byEnvironment: Record<string, number> = {}
  for (const c of conns) {
    const eng = String(c.engine ?? 'unknown')
    const env = String(c.environment ?? 'unknown')
    byEngine[eng] = (byEngine[eng] ?? 0) + 1
    byEnvironment[env] = (byEnvironment[env] ?? 0) + 1
  }

  const prefs = await readPreferences().catch(() => ({
    appearance: 'system',
    rowHeight: 28,
    editorSize: 13,
    queryLimit: 1000,
    prodRelockMinutes: 15,
    aiProvider: 'local',
    mcpEnabled: false,
  }))

  const license = await getLicenseStatus().catch(() => ({
    active: false,
    plan: 'free' as const,
    offlineGrace: false,
    verifiedSignature: false,
  }))

  const failedRuns = QueryRun.where('status', 'failed').orderByDesc('id').limit(25).get()
  const recentErrors = failedRuns.map(r => ({
    at: String(r.started_at ?? r.created_at ?? ''),
    source: String(r.source ?? 'unknown'),
    code: String(r.error_code ?? 'ERROR').slice(0, 40),
  }))

  return {
    generatedAt: new Date().toISOString(),
    app: {
      name: 'QueryBird',
      version: APP_VERSION,
    },
    system: {
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      bunVersion: typeof Bun !== 'undefined' ? Bun.version : process.version,
      uptimeSeconds: Math.round(process.uptime()),
      rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    },
    connections: {
      total: conns.length,
      byEngine,
      byEnvironment,
    },
    preferences: {
      appearance: prefs.appearance,
      rowHeight: prefs.rowHeight,
      editorSize: prefs.editorSize,
      queryLimit: prefs.queryLimit,
      prodRelockMinutes: prefs.prodRelockMinutes,
      aiProvider: prefs.aiProvider,
      mcpEnabled: prefs.mcpEnabled,
    },
    license: {
      active: license.active,
      plan: license.plan,
      offlineGrace: license.offlineGrace,
      verifiedSignature: Boolean(license.verifiedSignature),
    },
    recentErrors,
  }
}
