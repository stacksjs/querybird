import type { ProjectModelMeta } from './model-rules'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeModelIcon } from './model-rules'

interface IconifyCollection {
  width?: number
  height?: number
  icons?: Record<string, { body: string, width?: number, height?: number }>
  aliases?: Record<string, { parent: string }>
}

const COLLECTION_CACHE = new Map<string, IconifyCollection | null>()
const MAX_CACHED_COLLECTIONS = 12

/**
 * Fallback mapping to Iconify Hugeicons classes already bundled in QueryBird's
 * desktop stylesheet when an external collection (e.g. `lucide`) is not
 * installed in the target project's `node_modules`.
 */
const FALLBACK_ICON_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/key|credential|token|secret|password|auth/, 'i-hugeicons-key-01'],
  [/lock|shield|security|policy|audit/, 'i-hugeicons-square-lock-02'],
  [/activity|pulse|heart|metric|analytics|chart|pie|speed|dashboard/, 'i-hugeicons-activity-01'],
  [/branch|git|migration|workflow|tree|hierarchy|diagram/, 'i-hugeicons-git-branch'],
  [/queue|list|layers|stack|category|group/, 'i-hugeicons-layers-01'],
  [/clock|history|schedule|calendar|date/, 'i-hugeicons-clock-01'],
  [/timer|slow|stopwatch/, 'i-hugeicons-timer-02'],
  [/code|script|webhook|api|command|terminal|console/, 'i-hugeicons-source-code'],
  [/cloud|server|deploy|host|globe/, 'i-hugeicons-cloud'],
  [/folder|directory|archive|box|package/, 'i-hugeicons-folder-01'],
  [/star|favorite|highlight|bookmark/, 'i-hugeicons-star'],
  [/setting|slider|config|preference|tune|wrench/, 'i-hugeicons-settings-02'],
  [/chat|message|comment|mail|inbox|notification|bell/, 'i-hugeicons-ai-chat-02'],
  [/moon|night|wind|sleep/, 'i-hugeicons-moon-02'],
  [/sun|day|light/, 'i-hugeicons-sun-03'],
  [/download|import|export|arrow|transfer|transaction|payout|earning|coin|money|bank|billing|payment|credit|invoice|cart|order/, 'i-hugeicons-download-04'],
  [/view|eye|preview|search|find/, 'i-hugeicons-view'],
  [/db|database|storage|table|schema/, 'i-hugeicons-database'],
]

function parseIconClass(iconClass: string): { prefix: string, name: string } | null {
  const normalized = normalizeModelIcon(iconClass)
  if (!normalized)
    return null
  const body = normalized.slice(2)
  const sep = body.indexOf('-')
  if (sep <= 0 || sep >= body.length - 1)
    return null
  return { prefix: body.slice(0, sep), name: body.slice(sep + 1) }
}

function findCollectionPath(prefix: string, projectPath?: string): string | null {
  const candidates: string[] = []
  if (projectPath) {
    candidates.push(
      join(projectPath, 'node_modules', '@iconify-json', prefix, 'icons.json'),
      join(projectPath, 'node_modules', '@stacksjs', 'stx', 'node_modules', '@iconify-json', prefix, 'icons.json'),
    )
  }
  const cwd = process.cwd()
  if (cwd !== projectPath) {
    candidates.push(
      join(cwd, 'node_modules', '@iconify-json', prefix, 'icons.json'),
      join(cwd, 'node_modules', '@stacksjs', 'stx', 'node_modules', '@iconify-json', prefix, 'icons.json'),
    )
  }
  for (const candidate of candidates) {
    if (existsSync(candidate))
      return candidate
  }
  return null
}

function loadCollection(prefix: string, projectPath?: string): IconifyCollection | null {
  const filePath = findCollectionPath(prefix, projectPath)
  if (!filePath)
    return null
  if (COLLECTION_CACHE.has(filePath))
    return COLLECTION_CACHE.get(filePath) ?? null
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as IconifyCollection
    if (COLLECTION_CACHE.size >= MAX_CACHED_COLLECTIONS) {
      const oldest = COLLECTION_CACHE.keys().next().value
      if (oldest)
        COLLECTION_CACHE.delete(oldest)
    }
    COLLECTION_CACHE.set(filePath, parsed)
    return parsed
  }
  catch {
    COLLECTION_CACHE.set(filePath, null)
    return null
  }
}

function lookupGlyph(collection: IconifyCollection, name: string): { body: string, width: number, height: number } | null {
  let current = name
  for (let hop = 0; hop < 6; hop++) {
    const glyph = collection.icons?.[current]
    if (glyph?.body) {
      return {
        body: glyph.body,
        width: glyph.width ?? collection.width ?? 24,
        height: glyph.height ?? collection.height ?? 24,
      }
    }
    const alias = collection.aliases?.[current]
    if (!alias?.parent)
      break
    current = alias.parent
  }
  return null
}

function encodeSvgDataUri(body: string, width: number, height: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/')}`
}

function fallbackIconFor(iconClass: string): string {
  for (const [pattern, bundledClass] of FALLBACK_ICON_PATTERNS) {
    if (pattern.test(iconClass))
      return bundledClass
  }
  return 'i-hugeicons-layout-table-01'
}

export interface ResolvedModelIcons {
  /** Map from lowercase table name to guaranteed-renderable Iconify class name. */
  icons: Record<string, string>
  /** Dynamic CSS mask rules for resolved model icons not statically compiled into QueryBird's bundle. */
  iconCss: string
}

const CROSS_SET_HUGEICONS_MAP: Record<string, string> = {
  'user-round': 'user',
  'users-round': 'user-group',
  'map-pin': 'location-01',
  'map-pinned': 'location-01',
  'coins': 'coins-01',
  'mail-plus': 'mail-add-01',
  'mail': 'mail-01',
  'file-check': 'file-validation',
  'file-heart': 'file-favourite',
  'file-text': 'file-02',
  'scroll-text': 'file-02',
  'signature': 'pen-tool-01',
  'ticket-check': 'ticket-01',
  'package-check': 'package',
  'notebook-tabs': 'notebook',
  'chart-pie': 'pie-chart',
  'chart-bar': 'bar-chart',
  'chart-line': 'analytics-01',
  'log-in': 'login-01',
  'log-out': 'logout-01',
  'biceps-flexed': 'dumbbell-01',
  'key-round': 'key-01',
  'message-square-more': 'message-01',
  'message-square': 'message-01',
  'list-plus': 'task-add-01',
  'sliders-horizontal': 'preference-horizontal',
  'credit-card': 'credit-card',
  'calendar-days': 'calendar-01',
  'shield-check': 'shield-01',
  'bell-ring': 'notification-01',
  'building-2': 'building-01',
}

function lookupCrossCollectionHugeicon(
  name: string,
  hugeicons: IconifyCollection | null,
): { glyphName: string, glyph: { body: string, width: number, height: number } } | null {
  if (!hugeicons)
    return null
  const firstPart = name.split('-')[0] ?? ''
  const candidates = [
    CROSS_SET_HUGEICONS_MAP[name],
    name,
    `${name}-01`,
    `${name}-02`,
    firstPart,
    firstPart ? `${firstPart}-01` : '',
  ].filter((c): c is string => Boolean(c))

  for (const candidate of candidates) {
    const glyph = lookupGlyph(hugeicons, candidate)
    if (glyph)
      return { glyphName: candidate, glyph }
  }
  return null
}

/**
 * Resolves Stacks model `dashboard.icon` declarations into sidebar Iconify classes
 * and offline CSS mask rules read from local `@iconify-json/*` packages.
 */
export function resolveProjectModelIcons(models: readonly ProjectModelMeta[], projectPath?: string): ResolvedModelIcons {
  const icons: Record<string, string> = {}
  const cssRules: string[] = []
  const emittedClasses = new Set<string>()
  let hugeiconsCache: IconifyCollection | null | undefined

  const getHugeicons = (): IconifyCollection | null => {
    if (hugeiconsCache === undefined)
      hugeiconsCache = loadCollection('hugeicons', projectPath)
    return hugeiconsCache
  }

  for (const model of models) {
    if (!model.icon)
      continue
    const parsed = parseIconClass(model.icon)
    if (!parsed)
      continue
    const cssClass = `i-${parsed.prefix}-${parsed.name}`
    const tableKey = model.table.toLowerCase()

    if (emittedClasses.has(cssClass)) {
      icons[tableKey] = cssClass
      continue
    }

    const collection = parsed.prefix === 'hugeicons'
      ? getHugeicons()
      : loadCollection(parsed.prefix, projectPath)
    const glyph = collection ? lookupGlyph(collection, parsed.name) : null
    if (glyph) {
      const uri = encodeSvgDataUri(glyph.body, glyph.width, glyph.height)
      cssRules.push(
        `.${cssClass}{--qb-svg:url("${uri}");display:inline-block;width:1em;height:1em;background-color:currentColor;-webkit-mask-image:var(--qb-svg);mask-image:var(--qb-svg);-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-size:100% 100%;mask-size:100% 100%;}`,
      )
      emittedClasses.add(cssClass)
      icons[tableKey] = cssClass
      continue
    }

    if (parsed.prefix !== 'hugeicons') {
      const mapped = lookupCrossCollectionHugeicon(parsed.name, getHugeicons())
      if (mapped) {
        const mappedClass = `i-hugeicons-${mapped.glyphName}`
        if (!emittedClasses.has(mappedClass)) {
          const uri = encodeSvgDataUri(mapped.glyph.body, mapped.glyph.width, mapped.glyph.height)
          cssRules.push(
            `.${mappedClass}{--qb-svg:url("${uri}");display:inline-block;width:1em;height:1em;background-color:currentColor;-webkit-mask-image:var(--qb-svg);mask-image:var(--qb-svg);-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-size:100% 100%;mask-size:100% 100%;}`,
          )
          emittedClasses.add(mappedClass)
        }
        icons[tableKey] = mappedClass
        continue
      }
    }

    icons[tableKey] = fallbackIconFor(cssClass)
  }

  return {
    icons,
    iconCss: cssRules.join('\n'),
  }
}
