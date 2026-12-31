import type { ModelAttributeMeta, ModelRelationMeta, ModelStateMachine, ModelTraitsMeta, ProjectModelMeta } from './model-rules'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import { classifyTable, normalizeModelIcon, pluralizeSnake, toSnakeCase } from './model-rules'

export * from './model-rules'

const HEADER_SECTION_RE = /\b(?:attributes|traits|relationships|scopes|states)\s*:\s*\{/
const NAME_RE = /\bname\s*:\s*['"`]([^'"`]+)['"`]/
const TABLE_RE = /\btable\s*:\s*['"`]([^'"`]+)['"`]/
const PK_RE = /\bprimaryKey\s*:\s*['"`]([^'"`]+)['"`]/
const ICON_RE = /\bicon\s*:\s*['"`]([^'"`]+)['"`]/
const SECTION_RE = /\bsection\s*:\s*['"`]([^'"`]+)['"`]/
const DASHBOARD_BLOCK_RE = /\bdashboard\s*:\s*\{/
const TRAITS_BLOCK_RE = /\btraits\s*:\s*\{/
const ATTRS_BLOCK_RE = /\battributes\s*:\s*\{/
const SCOPES_BLOCK_RE = /\bscopes\s*:\s*\{/
const STATES_BLOCK_RE = /\bstates\s*:\s*\{/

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
  const sectionIdx = sourceText.search(HEADER_SECTION_RE)
  const headerSlice = sectionIdx >= 0 ? sourceText.slice(0, sectionIdx) : sourceText
  const nameMatch = headerSlice.match(NAME_RE)
  const tableMatch = headerSlice.match(TABLE_RE)
  const pkMatch = headerSlice.match(PK_RE)
  const dashboardBlock = extractBalancedBlock(sourceText, DASHBOARD_BLOCK_RE)
  const rawIcon = dashboardBlock.match(ICON_RE)?.[1] ?? headerSlice.match(ICON_RE)?.[1]
  const icon = normalizeModelIcon(rawIcon)
  const dashboardSection = dashboardBlock.match(SECTION_RE)?.[1]

  const name = nameMatch?.[1] ?? meta.name
  const table = tableMatch?.[1] ?? pluralizeSnake(name)
  const primaryKey = pkMatch?.[1] ?? 'id'

  const traitsBlock = extractBalancedBlock(sourceText, TRAITS_BLOCK_RE)
  const traits = parseTraits(traitsBlock, sourceText)
  const attributes = parseAttributes(extractBalancedBlock(sourceText, ATTRS_BLOCK_RE))
  const relationships = parseRelationships(sourceText)
  const scopes = parseTopLevelKeys(extractBalancedBlock(sourceText, SCOPES_BLOCK_RE))
  const states = parseStates(extractBalancedBlock(sourceText, STATES_BLOCK_RE))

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
    ...(icon ? { icon } : {}),
    ...(dashboardSection ? { dashboardSection } : {}),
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

const TRAIT_RES = {
  useSoftDeletes: /\buseSoftDeletes\s*:\s*(?!false\b)/,
  useAudit: /\buseAudit\s*:\s*(?!false\b)/,
  useActivityLog: /\buseActivityLog\s*:\s*(?!false\b)/,
  useUuid: /\buseUuid\s*:\s*(?!false\b)/,
  useTimestamps: /\buseTimestamps\s*:\s*(?!false\b)/,
  optimisticLocking: /\boptimisticLocking\s*:\s*(?!false\b)/,
  usePrunable: /\busePrunable\s*:\s*(?!false\b)/,
  taggable: /\btaggable\s*:\s*(?!false\b)/,
  useTaggable: /\buseTaggable\s*:\s*(?!false\b)/,
  categorizable: /\bcategorizable\s*:\s*(?!false\b)/,
  useCategorizable: /\buseCategorizable\s*:\s*(?!false\b)/,
  commentable: /\bcommentable\s*:\s*(?!false\b)/,
  useCommentable: /\buseCommentable\s*:\s*(?!false\b)/,
  likeable: /\blikeable\s*:\s*(?!false\b)/,
  useLikeable: /\buseLikeable\s*:\s*(?!false\b)/,
  belongsToTenant: /\bbelongsToTenant\s*:\s*(?!false\b)/,
} as const

const OPTIMISTIC_LOCKING_TRUE_RE = /\boptimisticLocking\s*:\s*true\b/
const PRUNING_RE = /\bpruning\s*(?:\(|:)/
const TENANT_TRUE_RE = /\bbelongsToTenant\s*:\s*true\b/

function parseTraits(block: string, fullSource: string): ModelTraitsMeta {
  return {
    softDeletes: TRAIT_RES.useSoftDeletes.test(block),
    auditable: TRAIT_RES.useAudit.test(block),
    activityLog: TRAIT_RES.useActivityLog.test(block),
    uuid: TRAIT_RES.useUuid.test(block),
    timestamps: TRAIT_RES.useTimestamps.test(block),
    optimisticLocking: TRAIT_RES.optimisticLocking.test(block) || OPTIMISTIC_LOCKING_TRUE_RE.test(fullSource),
    prunable: PRUNING_RE.test(fullSource) || TRAIT_RES.usePrunable.test(block),
    taggable: TRAIT_RES.taggable.test(block) || TRAIT_RES.useTaggable.test(block),
    categorizable: TRAIT_RES.categorizable.test(block) || TRAIT_RES.useCategorizable.test(block),
    commentable: TRAIT_RES.commentable.test(block) || TRAIT_RES.useCommentable.test(block),
    likeable: TRAIT_RES.likeable.test(block) || TRAIT_RES.useLikeable.test(block),
    belongsToTenant: TRAIT_RES.belongsToTenant.test(block) || TENANT_TRUE_RE.test(fullSource),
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
const REL_PATTERNS = REL_KINDS.map(kind => ({
  kind,
  arrayRe: new RegExp(`\\b${kind}\\s*:\\s*\\[([^\\]]+)\\]`),
  singleRe: new RegExp(`\\b${kind}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`),
  objRe: new RegExp(`\\b${kind}\\s*:\\s*\\{`),
}))

function parseRelationships(source: string): ModelRelationMeta[] {
  const out: ModelRelationMeta[] = []
  for (const { kind, arrayRe, singleRe, objRe } of REL_PATTERNS) {
    const arrayMatch = arrayRe.exec(source)
    if (arrayMatch) {
      for (const target of parseStringArray(arrayMatch[1]!)) {
        out.push({ kind, target, targetTable: pluralizeSnake(target) })
      }
      continue
    }
    const singleMatch = singleRe.exec(source)
    if (singleMatch?.[1]) {
      out.push({ kind, target: singleMatch[1], targetTable: pluralizeSnake(singleMatch[1]) })
      continue
    }
    const objBlock = extractBalancedBlock(source, objRe)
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

/** Fast count of unique model filenames without reading or parsing their contents. */
export function countProjectModelFiles(projectRoot: string): number {
  const root = resolve(projectRoot)
  const cached = MODEL_CACHE.get(root)
  if (cached && (Date.now() - cached.checkedAt) < MODEL_CACHE_TTL_MS)
    return cached.models.length
  const names = new Set<string>()
  for (const dir of [join(root, 'app/Models'), join(root, 'storage/framework/defaults/app/Models')]) {
    for (const filePath of walkModelFiles(dir))
      names.add(basename(filePath, extname(filePath)).toLowerCase())
  }
  return names.size
}

interface CachedProjectModels {
  fingerprint: string
  checkedAt: number
  models: ProjectModelMeta[]
  maskedByTable: Map<string, readonly string[]>
}

const MODEL_CACHE = new Map<string, CachedProjectModels>()
const MODEL_CACHE_TTL_MS = 30_000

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

function loadProjectModelsEntry(projectRoot: string): CachedProjectModels {
  const root = resolve(projectRoot)
  const now = Date.now()
  const cached = MODEL_CACHE.get(root)
  if (cached && (now - cached.checkedAt) < MODEL_CACHE_TTL_MS)
    return cached

  const dirs: Array<[string, 'app' | 'default']> = [
    [join(root, 'app/Models'), 'app'],
    [join(root, 'storage/framework/defaults/app/Models'), 'default'],
  ]
  const { fingerprint, files } = modelFilesFingerprint(dirs)
  if (cached && cached.fingerprint === fingerprint) {
    cached.checkedAt = now
    return cached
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
  const maskedByTable = new Map<string, readonly string[]>()
  for (const m of models) {
    if (m.maskedColumns.length)
      maskedByTable.set(m.table.toLowerCase(), m.maskedColumns.map(c => c.toLowerCase()))
  }
  const entry: CachedProjectModels = { fingerprint, checkedAt: now, models, maskedByTable }
  MODEL_CACHE.set(root, entry)
  return entry
}

/** Read all models in a Stacks project fast from `app/Models` (and optional framework defaults), cached by file mtimes. */
export function readProjectModels(projectRoot: string): ProjectModelMeta[] {
  return loadProjectModelsEntry(projectRoot).models
}

/** Cached O(1) lookup map from lowercase table name to lowercase masked column names. */
export function getProjectMaskedByTable(projectRoot: string): ReadonlyMap<string, readonly string[]> {
  return loadProjectModelsEntry(projectRoot).maskedByTable
}
