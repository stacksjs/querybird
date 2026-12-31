import type { Engine, Environment } from './connection'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface ImportedConnectionCandidate {
  id: string
  source: 'tableplus' | 'pgpass' | 'mycnf'
  name: string
  engine: Engine
  host?: string
  port?: number
  username?: string
  database?: string
  filePath?: string
  environment: Environment
}

export interface ImportedSshCandidate {
  id: string
  source: 'ssh-config'
  name: string
  host: string
  port: number
  user: string
  auth: 'agent' | 'key'
  identityFile?: string
  jumpHost?: string
}

export interface ExternalDiscoveryResult {
  connections: ImportedConnectionCandidate[]
  sshProfiles: ImportedSshCandidate[]
  sources: string[]
}

function isLocalHost(host?: string): boolean {
  if (!host)
    return true
  const h = host.toLowerCase().trim()
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]'
}

function inferEnv(rawEnv?: string, host?: string): Environment {
  const lower = (rawEnv ?? '').trim().toLowerCase()
  if (lower.includes('prod'))
    return 'production'
  if (lower.includes('stag'))
    return 'staging'
  if (lower.includes('local'))
    return 'local'
  return isLocalHost(host) ? 'local' : 'unknown'
}

/** Splits a `.pgpass` line on unescaped colons, returning only the first 4 fields (host, port, db, user). Field 5 (password) is discarded. */
function splitPgpassFields(line: string): [string, string, string, string] | null {
  const fields: string[] = []
  let cur = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (ch === '\\' && i + 1 < line.length) {
      cur += line[++i]!
      continue
    }
    if (ch === ':') {
      fields.push(cur)
      cur = ''
      if (fields.length === 4)
        break
      continue
    }
    cur += ch
  }
  if (fields.length < 4)
    return null
  return [fields[0]!, fields[1]!, fields[2]!, fields[3]!]
}

/** Parses `~/.pgpass` connection metadata while strictly discarding every password field. */
export function parsePgpass(text: string): ImportedConnectionCandidate[] {
  const out: ImportedConnectionCandidate[] = []
  const seen = new Set<string>()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#'))
      continue
    const fields = splitPgpassFields(line)
    if (!fields)
      continue
    const [rawHost, rawPort, rawDb, rawUser] = fields
    if (!rawHost || rawHost === '*')
      continue
    const host = rawHost.trim()
    const portNum = rawPort !== '*' && /^\d+$/.test(rawPort.trim()) ? Number(rawPort.trim()) : 5432
    const database = rawDb && rawDb !== '*' ? rawDb.trim() : undefined
    const username = rawUser && rawUser !== '*' ? rawUser.trim() : undefined
    const sig = `postgres:${host}:${portNum}:${database ?? ''}:${username ?? ''}`
    if (seen.has(sig))
      continue
    seen.add(sig)
    out.push({
      id: `pgpass:${out.length}`,
      source: 'pgpass',
      name: database ? `${database} (${host})` : `Postgres (${host})`,
      engine: 'postgres',
      host,
      port: portNum,
      username,
      database,
      environment: inferEnv(undefined, host),
    })
  }
  return out
}

/** Parses `~/.my.cnf` client sections while strictly ignoring password keys. */
export function parseMyCnf(text: string): ImportedConnectionCandidate[] {
  const sections = new Map<string, Record<string, string>>()
  let current = ''
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith(';'))
      continue
    const secMatch = /^\[([^\]]+)\]$/.exec(line)
    if (secMatch) {
      current = secMatch[1]!.trim().toLowerCase()
      if (!sections.has(current))
        sections.set(current, {})
      continue
    }
    if (!current)
      continue
    const eq = line.indexOf('=')
    if (eq < 0)
      continue
    const key = line.slice(0, eq).trim().toLowerCase()
    // Strictly ignore any password key so secrets are never parsed or retained.
    if (key === 'password' || key === 'pass' || key === 'passwd')
      continue
    let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('\'') && val.endsWith('\'')))
      val = val.slice(1, -1)
    sections.get(current)![key] = val
  }

  const out: ImportedConnectionCandidate[] = []
  const seen = new Set<string>()
  for (const secName of ['client', 'mysql', 'mysqldump']) {
    const sec = sections.get(secName)
    if (!sec)
      continue
    const host = sec.host || undefined
    const username = sec.user || undefined
    const database = sec.database || undefined
    if (!host && !username && !database)
      continue
    const port = sec.port && /^\d+$/.test(sec.port) ? Number(sec.port) : 3306
    const effectiveHost = host || '127.0.0.1'
    const sig = `mysql:${effectiveHost}:${port}:${database ?? ''}:${username ?? ''}`
    if (seen.has(sig))
      continue
    seen.add(sig)
    out.push({
      id: `mycnf:${out.length}`,
      source: 'mycnf',
      name: database ? `${database} (${effectiveHost})` : `MySQL (${effectiveHost})`,
      engine: 'mysql',
      host: effectiveHost,
      port,
      username,
      database,
      environment: inferEnv(undefined, effectiveHost),
    })
  }
  return out
}

/** Parses `~/.ssh/config` named Host blocks into reusable QueryBird SSH tunnel profiles. */
export function parseSshConfig(text: string, home = homedir()): ImportedSshCandidate[] {
  const out: ImportedSshCandidate[] = []
  const seen = new Set<string>()
  let activeAliases: string[] = []
  let current: { host?: string, port?: number, user?: string, identityFile?: string, jumpHost?: string } = {}

  const flush = () => {
    for (const alias of activeAliases) {
      if (!alias || /[*?!]/.test(alias))
        continue
      const host = current.host || alias
      const user = current.user || ''
      if (!host || !user)
        continue
      const key = alias.toLowerCase()
      if (seen.has(key))
        continue
      seen.add(key)
      out.push({
        id: `ssh:${out.length}`,
        source: 'ssh-config',
        name: alias,
        host,
        port: current.port && current.port > 0 && current.port <= 65535 ? current.port : 22,
        user,
        auth: current.identityFile ? 'key' : 'agent',
        ...(current.identityFile ? { identityFile: current.identityFile } : {}),
        ...(current.jumpHost ? { jumpHost: current.jumpHost } : {}),
      })
    }
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line)
      continue
    const match = /^([a-z0-9_-]+)(?:\s+|\s*=\s*)(.+)$/i.exec(line)
    if (!match)
      continue
    const key = match[1]!.toLowerCase()
    const val = match[2]!.trim().replace(/^"(.*)"$/, '$1')
    if (key === 'host') {
      flush()
      activeAliases = val.split(/\s+/).filter(Boolean)
      current = {}
      continue
    }
    if (!activeAliases.length)
      continue
    if (key === 'hostname')
      current.host = val
    else if (key === 'user')
      current.user = val
    else if (key === 'port' && /^\d+$/.test(val))
      current.port = Number(val)
    else if (key === 'identityfile')
      current.identityFile = val.startsWith('~/') ? join(home, val.slice(2)) : val
    else if (key === 'proxyjump')
      current.jumpHost = val
  }
  flush()
  return out
}

function mapTablePlusDriver(driver: unknown): Engine | null {
  const raw = String(driver ?? '').trim().toLowerCase()
  if (raw.includes('postgres'))
    return 'postgres'
  if (raw.includes('mariadb'))
    return 'mariadb'
  if (raw.includes('mysql'))
    return 'mysql'
  if (raw.includes('sqlite'))
    return 'sqlite'
  if (raw.includes('redis'))
    return 'redis'
  if (raw.includes('singlestore') || raw.includes('memsql'))
    return 'singlestore'
  if (raw.includes('libsql') || raw.includes('turso'))
    return 'turso'
  if (raw.includes('dynamodb'))
    return 'dynamodb'
  return null
}

/** Parses TablePlus `Connections.plist` (converted to JSON array) without touching passwords. */
export function parseTablePlusEntries(entries: unknown[]): ImportedConnectionCandidate[] {
  const out: ImportedConnectionCandidate[] = []
  for (const item of entries) {
    if (!item || typeof item !== 'object')
      continue
    const rec = item as Record<string, unknown>
    const engine = mapTablePlusDriver(rec.Driver)
    if (!engine)
      continue
    const name = String(rec.ConnectionName ?? rec.DatabaseName ?? '').trim()
    if (!name)
      continue
    const rawEnv = String(rec.Enviroment ?? rec.Environment ?? '')
    if (engine === 'sqlite') {
      const filePath = String(rec.DatabasePath ?? rec.DatabaseName ?? '').trim()
      if (!filePath)
        continue
      out.push({
        id: `tableplus:${out.length}`,
        source: 'tableplus',
        name,
        engine,
        filePath,
        environment: inferEnv(rawEnv, 'localhost'),
      })
      continue
    }
    const host = String(rec.DatabaseHost ?? '127.0.0.1').trim() || '127.0.0.1'
    const rawPort = Number(rec.DatabasePort)
    const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : undefined
    const username = typeof rec.DatabaseUser === 'string' && rec.DatabaseUser.trim() ? rec.DatabaseUser.trim() : undefined
    const database = typeof rec.DatabaseName === 'string' && rec.DatabaseName.trim() ? rec.DatabaseName.trim() : undefined
    out.push({
      id: `tableplus:${out.length}`,
      source: 'tableplus',
      name,
      engine,
      host,
      port,
      username,
      database,
      environment: inferEnv(rawEnv, host),
    })
  }
  return out
}

function readTablePlusPlist(home: string): ImportedConnectionCandidate[] {
  const plistPath = join(home, 'Library', 'Application Support', 'com.tinyapp.TablePlus', 'Data', 'Connections.plist')
  if (!existsSync(plistPath))
    return []
  try {
    const proc = Bun.spawnSync(['plutil', '-convert', 'json', '-o', '-', plistPath], { stdout: 'pipe', stderr: 'pipe' })
    if (proc.exitCode !== 0)
      return []
    const parsed = JSON.parse(new TextDecoder().decode(proc.stdout))
    return Array.isArray(parsed) ? parseTablePlusEntries(parsed) : []
  }
  catch {
    return []
  }
}

/** Discovers importable connections and SSH profiles from standard local developer configs without reading passwords. */
export function discoverExternalConnections(home = homedir()): ExternalDiscoveryResult {
  const connections: ImportedConnectionCandidate[] = []
  const sshProfiles: ImportedSshCandidate[] = []
  const sources: string[] = []

  const tp = readTablePlusPlist(home)
  if (tp.length) {
    connections.push(...tp)
    sources.push('TablePlus')
  }

  const pgpassPath = join(home, '.pgpass')
  if (existsSync(pgpassPath)) {
    try {
      const items = parsePgpass(readFileSync(pgpassPath, 'utf8'))
      if (items.length) {
        connections.push(...items)
        sources.push('~/.pgpass')
      }
    }
    catch { /* ignore unreadable */ }
  }

  const myCnfPath = join(home, '.my.cnf')
  if (existsSync(myCnfPath)) {
    try {
      const items = parseMyCnf(readFileSync(myCnfPath, 'utf8'))
      if (items.length) {
        connections.push(...items)
        sources.push('~/.my.cnf')
      }
    }
    catch { /* ignore unreadable */ }
  }

  const sshPath = join(home, '.ssh', 'config')
  if (existsSync(sshPath)) {
    try {
      const items = parseSshConfig(readFileSync(sshPath, 'utf8'), home)
      if (items.length) {
        sshProfiles.push(...items)
        sources.push('~/.ssh/config')
      }
    }
    catch { /* ignore unreadable */ }
  }

  return { connections, sshProfiles, sources }
}
