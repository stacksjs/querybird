import type { Engine, Environment } from '../connection'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { parseConnectionUrl } from '../connection-url'
import { countProjectModelFiles } from './models'

export interface ProjectCapabilities {
  hasBuddy: boolean
  hasModels: boolean
  hasSnapshot: boolean
  hasMigrations: boolean
  hasTinker: boolean
  snapshotPaths: string[]
}

export interface DiscoveredProjectConnection {
  name: string
  engine: Engine
  isDefault: boolean
  environment?: Environment
  filePath?: string
  host?: string
  port?: number
  username?: string
  password?: string
  database?: string
}

const IGNORED_REL_SEGMENT_RE = /(?:^|\/)(?:node_modules|\.git|\.local|\.cache|dist|\.build|storage\/native|storage\/framework|\.worktrees|[^/]+-worktrees)(?:\/|$)/i
const IGNORED_ABS_TEMP_RE = /(?:^|\/)(?:var\/folders|private\/tmp|tmp|temp)(?:\/|$)/i
const TEST_SQLITE_FILE_RE = /(?:^|\.)(?:test|testing|spec|tmp|scratch)\.(?:sqlite|sqlite3|db)$/i
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', ''])

function isIgnoredProjectPath(absPath: string, homeDir: string): boolean {
  const normalized = absPath.replaceAll('\\', '/')
  const normalizedHome = resolve(homeDir).replaceAll('\\', '/')
  const rel = normalized.startsWith(`${normalizedHome}/`) ? normalized.slice(normalizedHome.length + 1) : normalized
  if (IGNORED_REL_SEGMENT_RE.test(rel))
    return true
  // Only filter OS temp paths when homeDir itself is not a temp test directory.
  if (!IGNORED_ABS_TEMP_RE.test(normalizedHome) && IGNORED_ABS_TEMP_RE.test(normalized))
    return true
  return false
}

function inferEnvironment(host?: string, appEnv?: string): Environment {
  const lowerEnv = (appEnv || '').trim().toLowerCase()
  if (lowerEnv === 'production' || lowerEnv === 'prod')
    return 'production'
  if (lowerEnv === 'staging' || lowerEnv === 'stage')
    return 'staging'
  if (!host)
    return 'local'
  const lowerHost = host.trim().toLowerCase()
  if (LOCAL_HOSTS.has(lowerHost) || lowerHost.endsWith('.local') || lowerHost.endsWith('.localhost'))
    return 'local'
  return 'production'
}

export interface DiscoveredStacksProject {
  path: string
  name: string
  registryId?: string
  stacksVersion?: string
  capabilities: ProjectCapabilities
  connections: DiscoveredProjectConnection[]
  modelCount: number
}

interface RegistryEntry {
  id?: string
  name?: string
  path?: string
}

function readRegistryEntries(homeDir: string = homedir()): RegistryEntry[] {
  const candidates = [
    join(homeDir, '.stacks', 'projects.json'),
    join(homeDir, '.stacks', 'projects'),
  ]
  for (const file of candidates) {
    if (!existsSync(file))
      continue
    try {
      if (statSync(file).isDirectory()) {
        const entries: RegistryEntry[] = []
        for (const item of readdirSync(file)) {
          if (!item.endsWith('.json'))
            continue
          const parsed = JSON.parse(readFileSync(join(file, item), 'utf8')) as RegistryEntry
          if (parsed?.path)
            entries.push(parsed)
        }
        return entries
      }
      const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (Array.isArray(raw))
        return raw as RegistryEntry[]
      if (raw && typeof raw === 'object' && Array.isArray((raw as { projects?: unknown }).projects))
        return (raw as { projects: RegistryEntry[] }).projects
      if (raw && typeof raw === 'object') {
        return Object.entries(raw as Record<string, unknown>)
          .filter(([, val]) => val && typeof val === 'object')
          .map(([id, val]) => ({ id, ...(val as RegistryEntry) }))
      }
    }
    catch { /* skip malformed registry */ }
  }
  return []
}

function parseEnvFile(projectRoot: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const filename of ['.env', '.env.local', '.env.development']) {
    const full = join(projectRoot, filename)
    if (!existsSync(full))
      continue
    try {
      for (const rawLine of readFileSync(full, 'utf8').split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line || line.startsWith('#'))
          continue
        const eq = line.indexOf('=')
        if (eq <= 0)
          continue
        const key = line.slice(0, eq).trim()
        let val = line.slice(eq + 1).trim()
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('\'') && val.endsWith('\'')))
          val = val.slice(1, -1)
        if (!val.startsWith('encrypted:'))
          env[key] = val
      }
    }
    catch { /* ignore unreadable env file */ }
  }
  return env
}

function findSnapshotFiles(projectRoot: string): string[] {
  const dirs = [
    join(projectRoot, 'database/migrations/snapshot'),
    join(projectRoot, 'database/desktop/snapshot'),
    join(projectRoot, 'storage/framework/orm'),
  ]
  const found: string[] = []
  for (const dir of dirs) {
    if (!existsSync(dir))
      continue
    try {
      for (const file of readdirSync(dir)) {
        if (file.startsWith('model-snapshot') && file.endsWith('.json'))
          found.push(join(dir, file))
      }
    }
    catch { /* ignore */ }
  }
  return found
}

function normalizeEngine(raw: string): Engine {
  const lower = raw.toLowerCase()
  if (lower === 'postgresql' || lower === 'pg' || lower === 'postgres')
    return 'postgres'
  if (lower === 'mysql' || lower === 'mysql2')
    return 'mysql'
  if (lower === 'mariadb')
    return 'mariadb'
  if (lower === 'turso' || lower === 'libsql')
    return 'turso'
  if (lower === 'dynamodb')
    return 'dynamodb'
  if (lower === 'redis')
    return 'redis'
  if (lower === 'singlestore')
    return 'singlestore'
  if (lower === 'vitess')
    return 'vitess'
  return 'sqlite'
}

export function discoverProjectConnections(projectRoot: string): DiscoveredProjectConnection[] {
  const root = resolve(projectRoot)
  const env = parseEnvFile(root)
  const connections: DiscoveredProjectConnection[] = []

  if (env.DATABASE_URL) {
    try {
      const parsed = parseConnectionUrl(env.DATABASE_URL)
      if (parsed) {
        connections.push({
          name: 'DATABASE_URL',
          engine: parsed.engine,
          isDefault: true,
          environment: inferEnvironment(parsed.host, env.APP_ENV),
          filePath: parsed.filePath,
          host: parsed.host,
          port: parsed.port,
          username: parsed.username,
          password: parsed.password,
          database: parsed.database,
        })
      }
    }
    catch { /* ignore invalid DATABASE_URL */ }
  }

  const defaultDriver = normalizeEngine(env.DB_CONNECTION || 'sqlite')
  if (defaultDriver !== 'sqlite') {
    const host = env.DB_HOST || '127.0.0.1'
    connections.push({
      name: defaultDriver,
      engine: defaultDriver,
      isDefault: connections.length === 0,
      environment: inferEnvironment(host, env.APP_ENV),
      host,
      port: env.DB_PORT ? Number(env.DB_PORT) : (defaultDriver === 'postgres' ? 5432 : 3306),
      username: env.DB_USERNAME || env.DB_USER || (defaultDriver === 'postgres' ? 'postgres' : 'root'),
      password: env.DB_PASSWORD || undefined,
      database: env.DB_DATABASE || basename(root),
    })
  }

  // Check local SQLite files under database/ and database/desktop/
  for (const sub of ['database', join('database', 'desktop')]) {
    const dbDir = join(root, sub)
    if (!existsSync(dbDir))
      continue
    try {
      const sqliteFiles = readdirSync(dbDir)
        .filter(f => /\.(?:sqlite|sqlite3|db)$/.test(f) && !f.endsWith('-shm') && !f.endsWith('-wal') && !TEST_SQLITE_FILE_RE.test(f))
        .sort()
      for (const file of sqliteFiles) {
        const full = join(dbDir, file)
        if (connections.some(c => c.filePath === full))
          continue
        try {
          if (!statSync(full).isFile())
            continue
        }
        catch {
          continue
        }
        const label = sub.includes('desktop')
          ? `${file.replace(/\.(?:sqlite|sqlite3|db)$/, '')} (desktop)`
          : file.replace(/\.(?:sqlite|sqlite3|db)$/, '')
        connections.push({
          name: label,
          engine: 'sqlite',
          isDefault: connections.length === 0 && defaultDriver === 'sqlite',
          environment: 'local',
          filePath: full,
        })
      }
    }
    catch { /* ignore */ }
  }

  // Check explicit DB_DATABASE for sqlite
  if (defaultDriver === 'sqlite' && env.DB_DATABASE && env.DB_DATABASE !== ':memory:') {
    const full = isAbsolute(env.DB_DATABASE) ? env.DB_DATABASE : resolve(root, env.DB_DATABASE)
    if (existsSync(full) && !TEST_SQLITE_FILE_RE.test(basename(full)) && !connections.some(c => c.filePath === full)) {
      connections.unshift({
        name: basename(full, '.sqlite'),
        engine: 'sqlite',
        isDefault: true,
        environment: 'local',
        filePath: full,
      })
    }
  }

  // Optional Redis configuration from .env
  if (env.REDIS_URL) {
    try {
      const parsed = parseConnectionUrl(env.REDIS_URL)
      if (parsed && parsed.engine === 'redis' && !connections.some(c => c.engine === 'redis' && c.host === parsed.host && c.port === parsed.port)) {
        connections.push({
          name: 'redis',
          engine: 'redis',
          isDefault: false,
          environment: inferEnvironment(parsed.host, env.APP_ENV),
          host: parsed.host,
          port: parsed.port ?? 6379,
          username: parsed.username,
          password: parsed.password,
          database: parsed.database ?? '0',
        })
      }
    }
    catch { /* ignore invalid REDIS_URL */ }
  }
  else if (env.REDIS_HOST) {
    const port = env.REDIS_PORT ? Number(env.REDIS_PORT) : 6379
    if (!connections.some(c => c.engine === 'redis' && c.host === env.REDIS_HOST && c.port === port)) {
      connections.push({
        name: 'redis',
        engine: 'redis',
        isDefault: false,
        environment: inferEnvironment(env.REDIS_HOST, env.APP_ENV),
        host: env.REDIS_HOST,
        port,
        password: env.REDIS_PASSWORD || undefined,
        database: env.REDIS_DB || '0',
      })
    }
  }

  return connections
}

/** Inspect one directory to determine if it is a Stacks project and return its metadata. */
export function inspectStacksProject(projectRoot: string, registry?: { id?: string, name?: string }): DiscoveredStacksProject | null {
  const root = resolve(projectRoot)
  if (!existsSync(root))
    return null
  const pkgPath = join(root, 'package.json')
  const hasBuddy = existsSync(join(root, 'buddy'))
  let pkg: Record<string, unknown> = {}
  if (existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>
    }
    catch { /* ignore */ }
  }
  const deps = {
    ...((pkg.dependencies as Record<string, string>) ?? {}),
    ...((pkg.devDependencies as Record<string, string>) ?? {}),
  }
  const stacksVersion = deps.stacks ?? deps['@stacksjs/core'] ?? deps['@stacksjs/orm']
  const looksLikeStacks = hasBuddy || Boolean(stacksVersion) || existsSync(join(root, 'config/database.ts')) || existsSync(join(root, 'app/Models'))
  if (!looksLikeStacks)
    return null

  const snapshotPaths = findSnapshotFiles(root)
  const modelCount = countProjectModelFiles(root)
  const connections = discoverProjectConnections(root)
  const name = registry?.name || (typeof pkg.name === 'string' && pkg.name ? pkg.name : basename(root))

  return {
    path: root,
    name,
    ...(registry?.id ? { registryId: registry.id } : {}),
    ...(stacksVersion ? { stacksVersion } : {}),
    capabilities: {
      hasBuddy,
      hasModels: modelCount > 0,
      hasSnapshot: snapshotPaths.length > 0,
      hasMigrations: existsSync(join(root, 'database/migrations')) || existsSync(join(root, 'database/desktop')),
      hasTinker: hasBuddy,
      snapshotPaths,
    },
    connections,
    modelCount,
  }
}

const DISCOVER_CACHE = new Map<string, { at: number, results: DiscoveredStacksProject[] }>()
const DISCOVER_TTL_MS = 15_000

export function invalidateDiscoveryCache(): void {
  DISCOVER_CACHE.clear()
}

/** Default developer workspace roots scanned shallowly for local Stacks apps. */
const DEFAULT_SCAN_ROOTS = [
  join('Code', 'Apps'),
  'Code',
  'Projects',
  'Sites',
  'Developer',
  'Workspace',
  'src',
]

function scanWorkspaceRoots(homeDir: string): string[] {
  const candidates: string[] = []
  for (const rel of DEFAULT_SCAN_ROOTS) {
    const root = join(homeDir, rel)
    if (!existsSync(root))
      continue
    try {
      if (!statSync(root).isDirectory())
        continue
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.'))
          continue
        const full = join(root, entry.name)
        if (isIgnoredProjectPath(full, homeDir))
          continue
        // Quick signal check before parsing package.json / models
        if (existsSync(join(full, 'buddy')) || existsSync(join(full, 'app', 'Models')) || existsSync(join(full, 'config', 'database.ts')))
          candidates.push(full)
      }
    }
    catch { /* ignore unreadable dirs */ }
  }
  return candidates
}

/**
 * Discover Stacks projects registered on this computer (`~/.stacks/projects`),
 * plus local workspace roots (`~/Code/Apps`, `~/Code`, `~/Projects`, `~/Sites`,
 * `~/Developer`, `~/Workspace`, `~/src`), plus any extra paths provided by the caller.
 */
export function discoverStacksProjects(options: { homeDir?: string, extraPaths?: string[], scanMachine?: boolean } = {}): DiscoveredStacksProject[] {
  const home = options.homeDir ?? homedir()
  const scanMachine = options.scanMachine !== false
  const cacheKey = `${home}\0${scanMachine ? '1' : '0'}\0${(options.extraPaths ?? []).join('\0')}`
  const now = Date.now()
  const cached = DISCOVER_CACHE.get(cacheKey)
  if (cached && (now - cached.at) < DISCOVER_TTL_MS)
    return cached.results

  const seen = new Set<string>()
  const results: DiscoveredStacksProject[] = []

  const add = (dirPath: string, reg?: { id?: string, name?: string }, explicit = false) => {
    const abs = resolve(dirPath)
    if (seen.has(abs))
      return
    if (!explicit && isIgnoredProjectPath(abs, home))
      return
    seen.add(abs)
    const info = inspectStacksProject(abs, reg)
    if (info)
      results.push(info)
  }

  for (const entry of readRegistryEntries(home)) {
    if (entry.path)
      add(entry.path, { id: entry.id, name: entry.name })
  }
  if (scanMachine) {
    for (const dir of scanWorkspaceRoots(home))
      add(dir)
  }
  for (const extra of options.extraPaths ?? [])
    add(extra, undefined, true)

  const sorted = results.sort((a, b) => a.name.localeCompare(b.name))
  DISCOVER_CACHE.set(cacheKey, { at: now, results: sorted })
  return sorted
}
