import type { Cell, ResultColumn } from '../engines/types'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'

export type TableCategory = 'app' | 'trait' | 'framework'

export interface ModelAttributeMeta {
  name: string
  column: string
  type: string
  nullable: boolean
  unique: boolean
  hidden: boolean
  sensitive: boolean
  personal: boolean
  encrypted: boolean
  cast: string | null
  default: string | null
  enumValues?: string[]
  dashboardFormat?: string | null
}

export interface ModelRelationMeta {
  kind: string
  target: string
  targetTable: string
  foreignKey?: string
  pivotTable?: string
  through?: string
  morphName?: string
}

export interface ModelStateMachine {
  initial?: string
  transitions: Record<string, string[]>
}

export interface ModelTraitsMeta {
  softDeletes: boolean
  auditable: boolean
  activityLog: boolean
  uuid: boolean
  timestamps: boolean
  optimisticLocking: boolean
  prunable: boolean
  taggable: boolean
  categorizable: boolean
  commentable: boolean
  likeable: boolean
  belongsToTenant: boolean
}

export interface ProjectModelMeta {
  name: string
  table: string
  primaryKey: string
  file: string
  absoluteFile: string
  source: 'app' | 'default'
  category: TableCategory
  attributes: ModelAttributeMeta[]
  maskedColumns: string[]
  relationships: ModelRelationMeta[]
  scopes: string[]
  states: Record<string, ModelStateMachine>
  traits: ModelTraitsMeta
}

export const FRAMEWORK_TABLES = new Set([
  'migrations',
  'query_logs',
  'jobs',
  'failed_jobs',
  'job_batches',
  'dead_letter_jobs',
  'model_audits',
  'activities',
  'audit_chains',
  'security_events',
  'notifications',
  'notification_deliveries',
  'outbox_messages',
  'webhook_deliveries',
  'app_settings',
  'feature_flags',
  'cache_entries',
  'roles',
  'permissions',
  'role_permissions',
  'user_roles',
  'model_has_roles',
  'model_has_permissions',
  'workflow_executions',
  'workflow_steps',
  'personal_access_tokens',
  'magic_link_tokens',
  'oauth_access_tokens',
  'oauth_clients',
  'oauth_refresh_tokens',
  'sessions',
  'password_resets',
  'errors',
  'releases',
  'social_accounts',
  'passkeys',
])

export const TRAIT_TABLES = new Set([
  'tags',
  'taggables',
  'categories',
  'categorizables',
  'comments',
  'commentables',
  'likes',
  'likeables',
  'attachments',
  'media',
  'notes',
])

export function toSnakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
}

export function pluralizeSnake(name: string): string {
  const snake = toSnakeCase(name)
  if (!snake)
    return snake
  // Already-plural common endings (e.g. "users", "orders") vs singular -ss/-us/-is/-x/-z/-ch/-sh ("address" -> "addresses", "status" -> "statuses")
  if (/(?:ss|us|is|x|z|ch|sh)$/.test(snake))
    return `${snake}es`
  if (snake.endsWith('s'))
    return snake
  if (snake.endsWith('y') && !/[aeiou]y$/.test(snake))
    return `${snake.slice(0, -1)}ies`
  return `${snake}s`
}

export function classifyTable(tableName: string, model?: Pick<ProjectModelMeta, 'source'>): TableCategory {
  const lower = tableName.toLowerCase()
  if (TRAIT_TABLES.has(lower) || lower.endsWith('_taggables') || lower.endsWith('_categorizables'))
    return 'trait'
  if (FRAMEWORK_TABLES.has(lower))
    return 'framework'
  if (model?.source === 'default')
    return 'framework'
  return 'app'
}

/**
 * Parse a Stacks `defineModel({ ... })` file statically without executing
 * untrusted project code, so QueryBird can inspect models instantaneously
 * inside the packaged app and across older Stacks versions.
 */
export function parseModelSource(
  sourceText: string,
  meta: { name: string, file: string, absoluteFile: string, source: 'app' | 'default' },
): ProjectModelMeta {
  // Match top-level model properties before attributes/traits blocks so nested attribute keys never shadow them.
  const headerSlice = sourceText.slice(0, sourceText.search(/\b(?:attributes|traits|relationships|scopes|states)\s*:\s*\{/) >>> 0 || sourceText.length)
  const nameMatch = headerSlice.match(/\bname\s*:\s*['"`]([^'"`]+)['"`]/)
  const tableMatch = headerSlice.match(/\btable\s*:\s*['"`]([^'"`]+)['"`]/)
  const pkMatch = headerSlice.match(/\bprimaryKey\s*:\s*['"`]([^'"`]+)['"`]/)

  const name = nameMatch?.[1] ?? meta.name
  const table = tableMatch?.[1] ?? pluralizeSnake(name)
  const primaryKey = pkMatch?.[1] ?? 'id'

  const traitsBlock = extractBalancedBlock(sourceText, /\btraits\s*:\s*\{/)
  const traits = parseTraits(traitsBlock, sourceText)
  const attributes = parseAttributes(extractBalancedBlock(sourceText, /\battributes\s*:\s*\{/))
  const relationships = parseRelationships(sourceText)
  const scopes = parseTopLevelKeys(extractBalancedBlock(sourceText, /\bscopes\s*:\s*\{/))
  const states = parseStates(extractBalancedBlock(sourceText, /\bstates\s*:\s*\{/))

  const maskedColumns = attributes
    .filter(a => a.hidden || a.sensitive || a.encrypted)
    .map(a => a.column)

  const category = classifyTable(table, { source: meta.source })

  return {
    name,
    table,
    primaryKey,
    file: meta.file,
    absoluteFile: meta.absoluteFile,
    source: meta.source,
    category,
    attributes,
    maskedColumns,
    relationships,
    scopes,
    states,
    traits,
  }
}

export function extractBalancedBlock(source: string, pattern: RegExp): string {
  const match = pattern.exec(source)
  if (!match)
    return ''
  const openIndex = source.indexOf('{', match.index + match[0].length - 1)
  if (openIndex < 0)
    return ''
  let depth = 0
  let quote: string | null = null
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote)
        quote = null
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i)
      i = nl < 0 ? source.length : nl
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end < 0 ? source.length : end + 1
      continue
    }
    if (ch === '{')
      depth++
    else if (ch === '}') {
      depth--
      if (depth === 0)
        return source.slice(openIndex + 1, i)
    }
  }
  return ''
}

function parseTopLevelEntries(block: string): Array<{ key: string, body: string }> {
  const entries: Array<{ key: string, body: string }> = []
  let i = 0
  const len = block.length
  while (i < len) {
    while (i < len && /[\s,]/.test(block[i]!))
      i++
    if (i >= len)
      break
    if (block[i] === '/' && block[i + 1] === '/') {
      const nl = block.indexOf('\n', i)
      i = nl < 0 ? len : nl + 1
      continue
    }
    if (block[i] === '/' && block[i + 1] === '*') {
      const end = block.indexOf('*/', i + 2)
      i = end < 0 ? len : end + 2
      continue
    }
    const keyMatch = /^(?:['"`]([^'"`]+)['"`]|([A-Za-z_$][\w$]*))\s*(?:\([^)]*\))?\s*[:{]/.exec(block.slice(i))
    if (!keyMatch) {
      i++
      continue
    }
    const key = (keyMatch[1] ?? keyMatch[2])!
    const afterKey = i + keyMatch[0].length
    const opener = block[afterKey - 1]
    if (opener === '{') {
      const sub = extractBalancedBlock(block.slice(afterKey - 1), /^\{/)
      entries.push({ key, body: sub })
      i = afterKey + sub.length + 1
      continue
    }
    // Skip whitespace after `:`
    let j = afterKey
    while (j < len && /\s/.test(block[j]!))
      j++
    if (block[j] === '{') {
      const sub = extractBalancedBlock(block.slice(j), /^\{/)
      entries.push({ key, body: sub })
      i = j + sub.length + 2
    }
    else {
      // Scan until top-level comma or end
      let depth = 0
      let quote: string | null = null
      let k = j
      while (k < len) {
        const ch = block[k]!
        if (quote) {
          if (ch === '\\') { k += 2; continue }
          if (ch === quote) quote = null
          k++
          continue
        }
        if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; k++; continue }
        if (ch === '{' || ch === '[' || ch === '(') depth++
        else if (ch === '}' || ch === ']' || ch === ')') depth--
        else if (ch === ',' && depth === 0) break
        k++
      }
      entries.push({ key, body: block.slice(j, k).trim() })
      i = k + 1
    }
  }
  return entries
}

function parseTopLevelKeys(block: string): string[] {
  return parseTopLevelEntries(block).map(e => e.key)
}

function parseStringArray(text: string): string[] {
  const values: string[] = []
  const re = /['"`]([^'"`]+)['"`]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null)
    values.push(m[1]!)
  return values
}

function parseAttributes(block: string): ModelAttributeMeta[] {
  if (!block)
    return []
  return parseTopLevelEntries(block).map(({ key, body }) => {
    const column = toSnakeCase(key)
    const hidden = /\bhidden\s*:\s*true\b/.test(body)
    const sensitive = /\bsensitive\s*:\s*true\b/.test(body)
    const personal = /\bpersonal\s*:\s*true\b/.test(body)
    const encrypted = /\bencrypted\s*:\s*true\b/.test(body) || /\bcast\s*:\s*['"`]encrypted['"`]/.test(body)
    const unique = /\bunique\s*:\s*true\b/.test(body)
    const nullable = /\brequired\s*:\s*false\b/.test(body) || /\.optional\(\)/.test(body) || /\.nullable\(\)/.test(body)
    const castMatch = /\bcast\s*:\s*['"`]([^'"`]+)['"`]/.exec(body)
    const defaultMatch = /\bdefault\s*:\s*(?:['"`]([^'"`]+)['"`]|(true|false|-?\d+(?:\.\d+)?))/.exec(body)
    const enumMatch = /schema\.enum\(\s*\[([^\]]+)\]\s*\)/.exec(body) ?? /\benum\s*:\s*\[([^\]]+)\]/.exec(body)
    const enumValues = enumMatch ? parseStringArray(enumMatch[1]!) : undefined
    const typeMatch = /schema\.(string|number|boolean|json|enum|date|timestamp|integer)\s*\(/.exec(body)
    const dashMatch = /\bformat\s*:\s*['"`]([^'"`]+)['"`]/.exec(body)
    return {
      name: key,
      column,
      type: typeMatch?.[1] ?? castMatch?.[1] ?? 'string',
      nullable,
      unique,
      hidden,
      sensitive,
      personal,
      encrypted,
      cast: castMatch?.[1] ?? null,
      default: defaultMatch ? (defaultMatch[1] ?? defaultMatch[2] ?? null) : null,
      ...(enumValues?.length ? { enumValues } : {}),
      ...(dashMatch?.[1] ? { dashboardFormat: dashMatch[1] } : {}),
    }
  })
}

function parseTraits(block: string, fullSource: string): ModelTraitsMeta {
  const has = (name: string): boolean => new RegExp(`\\b${name}\\s*:\\s*(?!false\\b)`).test(block)
  return {
    softDeletes: has('useSoftDeletes'),
    auditable: has('useAudit'),
    activityLog: has('useActivityLog'),
    uuid: has('useUuid'),
    timestamps: has('useTimestamps'),
    optimisticLocking: has('optimisticLocking') || /\boptimisticLocking\s*:\s*true\b/.test(fullSource),
    prunable: /\bpruning\s*(?:\(|:)/.test(fullSource) || has('usePrunable'),
    taggable: has('taggable') || has('useTaggable'),
    categorizable: has('categorizable') || has('useCategorizable'),
    commentable: has('commentable') || has('useCommentable'),
    likeable: has('likeable') || has('useLikeable'),
    belongsToTenant: has('belongsToTenant') || /\bbelongsToTenant\s*:\s*true\b/.test(fullSource),
  }
}

function parseStates(block: string): Record<string, ModelStateMachine> {
  const out: Record<string, ModelStateMachine> = {}
  if (!block)
    return out
  for (const { key, body } of parseTopLevelEntries(block)) {
    const initialMatch = /\binitial\s*:\s*['"`]([^'"`]+)['"`]/.exec(body)
    const transitionsBlock = extractBalancedBlock(body, /\btransitions\s*:\s*\{/)
    const transitions: Record<string, string[]> = {}
    for (const entry of parseTopLevelEntries(transitionsBlock)) {
      transitions[entry.key] = parseStringArray(entry.body)
    }
    out[key] = {
      ...(initialMatch?.[1] ? { initial: initialMatch[1] } : {}),
      transitions,
    }
  }
  return out
}

const REL_KINDS = ['belongsTo', 'hasMany', 'hasOne', 'belongsToMany', 'hasOneThrough', 'hasManyThrough', 'morphOne', 'morphMany', 'morphTo'] as const

function parseRelationships(source: string): ModelRelationMeta[] {
  const out: ModelRelationMeta[] = []
  for (const kind of REL_KINDS) {
    const arrayMatch = new RegExp(`\\b${kind}\\s*:\\s*\\[([^\\]]+)\\]`).exec(source)
    if (arrayMatch) {
      for (const target of parseStringArray(arrayMatch[1]!)) {
        out.push({ kind, target, targetTable: pluralizeSnake(target) })
      }
      continue
    }
    const singleMatch = new RegExp(`\\b${kind}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`).exec(source)
    if (singleMatch?.[1]) {
      out.push({ kind, target: singleMatch[1], targetTable: pluralizeSnake(singleMatch[1]) })
      continue
    }
    const objBlock = extractBalancedBlock(source, new RegExp(`\\b${kind}\\s*:\\s*\\{`))
    if (objBlock) {
      for (const entry of parseTopLevelEntries(objBlock)) {
        const targetMatch = /\bmodel\s*:\s*['"`]([^'"`]+)['"`]/.exec(entry.body)
        const target = targetMatch?.[1] ?? entry.key
        const fkMatch = /\bforeignKey\s*:\s*['"`]([^'"`]+)['"`]/.exec(entry.body)
        const pivotMatch = /\b(?:pivotTable|table)\s*:\s*['"`]([^'"`]+)['"`]/.exec(entry.body)
        const throughMatch = /\bthrough\s*:\s*['"`]([^'"`]+)['"`]/.exec(entry.body)
        out.push({
          kind,
          target,
          targetTable: pluralizeSnake(target),
          ...(fkMatch?.[1] ? { foreignKey: fkMatch[1] } : {}),
          ...(pivotMatch?.[1] ? { pivotTable: pivotMatch[1] } : {}),
          ...(throughMatch?.[1] ? { through: throughMatch[1] } : {}),
        })
      }
    }
  }
  return out
}

function walkModelFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir))
    return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory())
      walkModelFiles(full, out)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') && !entry.name.endsWith('.test.ts'))
      out.push(full)
  }
  return out
}

interface CachedProjectModels {
  fingerprint: string
  checkedAt: number
  models: ProjectModelMeta[]
}

const MODEL_CACHE = new Map<string, CachedProjectModels>()
const MODEL_CACHE_TTL_MS = 3000

export function invalidateProjectModelsCache(projectRoot?: string): void {
  if (projectRoot)
    MODEL_CACHE.delete(resolve(projectRoot))
  else
    MODEL_CACHE.clear()
}

function modelFilesFingerprint(dirs: Array<[string, 'app' | 'default']>): { fingerprint: string, files: Array<[string, 'app' | 'default']> } {
  const files: Array<[string, 'app' | 'default']> = []
  const parts: string[] = []
  for (const [dir, source] of dirs) {
    for (const filePath of walkModelFiles(dir)) {
      files.push([filePath, source])
      try {
        const st = statSync(filePath)
        parts.push(`${filePath}:${st.mtimeMs}:${st.size}`)
      }
      catch {
        parts.push(`${filePath}:0:0`)
      }
    }
  }
  return { fingerprint: parts.join('|'), files }
}

/** Read all models in a Stacks project fast from `app/Models` (and optional framework defaults), cached by file mtimes. */
export function readProjectModels(projectRoot: string): ProjectModelMeta[] {
  const root = resolve(projectRoot)
  const now = Date.now()
  const cached = MODEL_CACHE.get(root)
  if (cached && (now - cached.checkedAt) < MODEL_CACHE_TTL_MS)
    return cached.models

  const dirs: Array<[string, 'app' | 'default']> = [
    [join(root, 'app/Models'), 'app'],
    [join(root, 'storage/framework/defaults/app/Models'), 'default'],
  ]
  const { fingerprint, files } = modelFilesFingerprint(dirs)
  if (cached && cached.fingerprint === fingerprint) {
    cached.checkedAt = now
    return cached.models
  }

  const seen = new Map<string, ProjectModelMeta>()
  for (const [filePath, source] of files) {
    const name = basename(filePath, extname(filePath))
    const key = name.toLowerCase()
    if (seen.has(key))
      continue
    try {
      const text = readFileSync(filePath, 'utf8')
      if (!text.includes('defineModel') && !text.includes('attributes'))
        continue
      seen.set(key, parseModelSource(text, {
        name,
        file: relative(root, filePath),
        absoluteFile: filePath,
        source,
      }))
    }
    catch { /* skip unreadable model file */ }
  }
  const models = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  MODEL_CACHE.set(root, { fingerprint, checkedAt: now, models })
  return models
}

/** Rule 10 (Section 9): mask hidden/sensitive/encrypted columns until explicitly revealed. */
export const MASKED_PLACEHOLDER = '••••••••'

/** Well-known credential and secret column names masked by default even on standalone databases without Stacks models. */
export const SENSITIVE_COLUMN_NAMES: readonly string[] = [
  'password',
  'password_hash',
  'passwd',
  'secret',
  'secret_key',
  'client_secret',
  'private_key',
  'api_key',
  'api_secret',
  'access_token',
  'refresh_token',
  'payment_token',
  'remember_token',
  'token_hash',
  'secret_ref',
  'two_factor_secret',
  'recovery_codes',
  'ssn',
  'credit_card',
  'card_number',
  'cvv',
]

const SENSITIVE_COLUMN_SET = new Set<string>(SENSITIVE_COLUMN_NAMES)

export function isSensitiveColumnName(column: string): boolean {
  return SENSITIVE_COLUMN_SET.has(column.toLowerCase())
}

export function maskRowCells(
  columns: ResultColumn[],
  rows: Cell[][],
  maskedColumns: ReadonlySet<string>,
  revealedColumns: ReadonlySet<string> = new Set(),
): { rows: Cell[][], maskedIndexes: number[] } {
  if (!maskedColumns.size)
    return { rows, maskedIndexes: [] }
  const maskedIndexes: number[] = []
  columns.forEach((col, index) => {
    const lower = col.name.toLowerCase()
    if (maskedColumns.has(lower) && !revealedColumns.has(lower))
      maskedIndexes.push(index)
  })
  if (!maskedIndexes.length)
    return { rows, maskedIndexes: [] }
  const idxSet = new Set(maskedIndexes)
  const maskedRows = rows.map(row => row.map((cell, index) => {
    if (!idxSet.has(index) || cell === null)
      return cell
    return MASKED_PLACEHOLDER
  }))
  return { rows: maskedRows, maskedIndexes }
}

/** Returns legal next states for a given column value from a model's `states` machine. */
export function legalNextStates(model: ProjectModelMeta | undefined, column: string, current: string | null): string[] | null {
  if (!model)
    return null
  const machine = model.states[column] ?? model.states[toSnakeCase(column)]
  if (!machine)
    return null
  if (!current)
    return machine.initial ? [machine.initial] : Object.keys(machine.transitions)
  const next = machine.transitions[current] ?? []
  return [current, ...next.filter(v => v !== current)]
}
