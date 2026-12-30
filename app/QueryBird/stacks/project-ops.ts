import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { EngineFailure } from '../engines/errors'

export interface MigrationItem {
  file: string
  name: string
  status: 'applied' | 'pending' | 'attention'
  batch?: number
  detail?: string
}

export interface MigrationStatusReport {
  pending: MigrationItem[]
  applied: MigrationItem[]
  attention: MigrationItem[]
  drift: string[]
  source: 'buddy' | 'filesystem'
}

export interface CloudTargetInfo {
  name: string
  environment: 'local' | 'staging' | 'production' | 'unknown'
  host: string
  port: number
  user: string
  database?: string
  engine?: string
}

export interface DeepLinkTarget {
  project?: string
  table?: string
  connection?: string
}

export async function runBuddyCommand(
  projectRoot: string,
  args: string[],
  timeoutMs = 30_000,
): Promise<{ ok: boolean, stdout: string, stderr: string, code: number }> {
  const root = resolve(projectRoot)
  const buddy = join(root, 'buddy')
  if (!existsSync(buddy))
    return { ok: false, stdout: '', stderr: `No buddy CLI found in ${root}.`, code: 127 }

  const proc = Bun.spawn(['bun', buddy, ...args], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, NO_COLOR: '1', CI: '1' },
  })
  const timer = setTimeout(() => {
    try { proc.kill('SIGKILL') }
    catch { /* ignore */ }
  }, timeoutMs)

  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { ok: code === 0, stdout, stderr, code }
  }
  finally {
    clearTimeout(timer)
  }
}

export async function inspectMigrations(
  projectRoot: string,
  appliedFiles?: Set<string> | (() => Promise<Set<string>>),
): Promise<MigrationStatusReport> {
  const root = resolve(projectRoot)
  const res = await runBuddyCommand(root, ['migrate:status', '--json'], 15_000)
  if (res.ok && res.stdout.trim()) {
    try {
      const jsonStart = res.stdout.indexOf('{')
      const parsed = JSON.parse(jsonStart >= 0 ? res.stdout.slice(jsonStart) : res.stdout) as Record<string, unknown>
      const pending = toMigrationItems(parsed.pending, 'pending')
      const applied = toMigrationItems(parsed.applied, 'applied')
      const attention = [
        ...toMigrationItems(parsed.stranded, 'attention', 'Stranded migration'),
        ...toMigrationItems(parsed.orphaned, 'attention', 'Orphaned ledger entry'),
        ...toMigrationItems(parsed.attention, 'attention'),
      ]
      const drift = Array.isArray(parsed.drift) ? parsed.drift.map(String) : []
      return { pending, applied, attention, drift, source: 'buddy' }
    }
    catch { /* fall back to filesystem scan */ }
  }

  // Fallback: compare filesystem migrations with known applied rows from `migrations` table
  const migDir = existsSync(join(root, 'database/migrations'))
    ? join(root, 'database/migrations')
    : join(root, 'database/desktop')
  const files = existsSync(migDir)
    ? readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()
    : []
  const applied: MigrationItem[] = []
  const pending: MigrationItem[] = []
  const attention: MigrationItem[] = []

  const known = typeof appliedFiles === 'function' ? await appliedFiles() : (appliedFiles ?? new Set<string>())
  const fileSet = new Set(files)
  for (const file of files) {
    if (known.has(file))
      applied.push({ file, name: file.replace(/\.sql$/, ''), status: 'applied' })
    else
      pending.push({ file, name: file.replace(/\.sql$/, ''), status: 'pending' })
  }
  for (const ledgerFile of known) {
    if (!fileSet.has(ledgerFile))
      attention.push({ file: ledgerFile, name: ledgerFile.replace(/\.sql$/, ''), status: 'attention', detail: 'Recorded in migrations table, but file is missing on disk.' })
  }

  return { pending, applied, attention, drift: [], source: 'filesystem' }
}

function toMigrationItems(raw: unknown, status: MigrationItem['status'], defaultDetail?: string): MigrationItem[] {
  if (!Array.isArray(raw))
    return []
  return raw.map((item) => {
    if (typeof item === 'string')
      return { file: item, name: item.replace(/\.sql$/, ''), status, ...(defaultDetail ? { detail: defaultDetail } : {}) }
    const obj = item as Record<string, unknown>
    const file = String(obj.file ?? obj.name ?? '')
    return {
      file,
      name: String(obj.name ?? file.replace(/\.sql$/, '')),
      status,
      ...(typeof obj.batch === 'number' ? { batch: obj.batch } : {}),
      ...(obj.detail || obj.reason || defaultDetail ? { detail: String(obj.detail ?? obj.reason ?? defaultDetail) } : {}),
    }
  })
}

const CLOUD_TARGETS_CACHE = new Map<string, { at: number, targets: CloudTargetInfo[] }>()
const CLOUD_TARGETS_TTL_MS = 15_000

export async function discoverCloudTargets(projectRoot: string): Promise<CloudTargetInfo[]> {
  const root = resolve(projectRoot)
  const now = Date.now()
  const cached = CLOUD_TARGETS_CACHE.get(root)
  if (cached && (now - cached.at) < CLOUD_TARGETS_TTL_MS)
    return cached.targets

  const res = await runBuddyCommand(root, ['cloud:targets', '--json'], 12_000)
  if (!res.ok || !res.stdout.trim()) {
    CLOUD_TARGETS_CACHE.set(root, { at: now, targets: [] })
    return []
  }
  try {
    const start = Math.min(
      res.stdout.indexOf('[') >= 0 ? res.stdout.indexOf('[') : Number.POSITIVE_INFINITY,
      res.stdout.indexOf('{') >= 0 ? res.stdout.indexOf('{') : Number.POSITIVE_INFINITY,
    )
    if (!Number.isFinite(start))
      return []
    const parsed = JSON.parse(res.stdout.slice(start)) as unknown
    const list = Array.isArray(parsed) ? parsed : ((parsed as { targets?: unknown[] }).targets ?? [])
    const targets = list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const envRaw = String(item.environment ?? item.env ?? 'production').toLowerCase()
        const environment: CloudTargetInfo['environment'] = envRaw.includes('prod')
          ? 'production'
          : envRaw.includes('stag')
            ? 'staging'
            : envRaw.includes('local')
              ? 'local'
              : 'unknown'
        return {
          name: String(item.name ?? item.host ?? 'server'),
          environment,
          host: String(item.host ?? item.ip ?? ''),
          port: Number(item.port ?? 22) || 22,
          user: String(item.user ?? item.username ?? 'deploy'),
          ...(item.database ? { database: String(item.database) } : {}),
          ...(item.engine ? { engine: String(item.engine) } : {}),
        }
      })
      .filter(t => Boolean(t.host))
    CLOUD_TARGETS_CACHE.set(root, { at: now, targets })
    return targets
  }
  catch {
    return []
  }
}

export function previewModelColumnAddition(modelFilePath: string, column: { name: string, type: string, nullable?: boolean, unique?: boolean, defaultValue?: string }): { before: string, after: string, modelSnippet: string } {
  if (!existsSync(modelFilePath))
    throw new EngineFailure({ message: `Model file not found: ${modelFilePath}`, code: 'NOT_FOUND' })
  const cleanName = column.name.trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cleanName))
    throw new EngineFailure({ message: `Column name "${column.name}" must contain only letters, digits and underscores.`, code: 'INVALID_IDENTIFIER' })
  const before = readFileSync(modelFilePath, 'utf8')
  const camel = cleanName.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase())
  if (new RegExp(`\\b(?:${camel}|${cleanName})\\s*:\\s*\\{`).test(before))
    throw new EngineFailure({ message: `Attribute "${camel}" already exists in this model.`, code: 'DUPLICATE_ATTRIBUTE' })
  const ruleKind = /int|num|dec|real|float/i.test(column.type)
    ? 'number()'
    : /bool/i.test(column.type)
      ? 'boolean()'
      : /json/i.test(column.type)
        ? 'json()'
        : 'string()'
  const ruleChain = column.nullable ? `schema.${ruleKind}.optional()` : `schema.${ruleKind}.required()`
  const lines = [
    `    ${camel}: {`,
    `      required: ${column.nullable ? 'false' : 'true'},`,
    ...(column.unique ? ['      unique: true,'] : []),
    `      fillable: true,`,
    ...(column.defaultValue ? [`      default: ${JSON.stringify(column.defaultValue)},`] : []),
    `      validation: { rule: ${ruleChain} },`,
    `    },`,
  ]
  const modelSnippet = lines.join('\n')
  const attrMatch = /\battributes\s*:\s*\{/.exec(before)
  const after = attrMatch
    ? `${before.slice(0, attrMatch.index + attrMatch[0].length)}\n${modelSnippet}${before.slice(attrMatch.index + attrMatch[0].length)}`
    : `${before}\n// Suggested attribute:\n${modelSnippet}\n`
  return { before, after, modelSnippet }
}

export function parseQueryBirdUri(uri: string): DeepLinkTarget | null {
  try {
    const url = new URL(uri)
    if (url.protocol !== 'querybird:')
      return null
    return {
      ...(url.searchParams.get('project') ? { project: url.searchParams.get('project')! } : {}),
      ...(url.searchParams.get('table') ? { table: url.searchParams.get('table')! } : {}),
      ...(url.searchParams.get('connection') ? { connection: url.searchParams.get('connection')! } : {}),
    }
  }
  catch {
    return null
  }
}

export async function openFileInEditor(filePath: string): Promise<{ opened: boolean, editor: string }> {
  const abs = resolve(filePath)
  if (!existsSync(abs))
    throw new EngineFailure({ message: `File not found: ${abs}`, code: 'NOT_FOUND' })
  const editor = (process.env.VISUAL || process.env.EDITOR || (process.platform === 'darwin' ? 'open' : 'xdg-open')).trim()
  // Respect quoted executable paths (e.g. "/Applications/Visual Studio Code.app/.../code" -g)
  const tokens: string[] = []
  const re = /"([^"]+)"|'([^']+)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(editor)) !== null)
    tokens.push(m[1] ?? m[2] ?? m[3]!)
  const cmd = tokens.length ? tokens : [editor]
  const proc = Bun.spawn([...cmd, abs], { stdout: 'ignore', stderr: 'ignore' })
  const code = await proc.exited
  return { opened: code === 0, editor }
}
