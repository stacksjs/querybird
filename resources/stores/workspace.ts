import type { Catalog, CatalogTable } from 'bun-query-builder/inspect'
import type { ProjectModelMeta } from '../../app/QueryBird/stacks/model-rules'
import type { TableQuery } from '../functions/table-session'
import type { ConnectionInfo } from './connections'
import { batch, defineStore, derived, memo, registerStoresClient, state } from '@stacksjs/stx'
import { quoteTable } from '../../app/QueryBird/sql/select'
import { agent } from '../functions/agent-client'
import { applyDynamicIconCss } from '../functions/desktop-bridge'
import { changesStore } from './changes'
import { shellStore } from './shell'

export interface TableTarget { schema: string, name: string }
export type ProjectViewKind = 'migrations' | 'queue' | 'slow-queries' | 'audit' | 'tinker'
export interface WorkTab {
  id: string
  kind: 'table' | 'query' | 'structure' | 'schema-diff' | 'processes' | 'diagram' | 'key' | 'item' | ProjectViewKind
  title: string
  target?: TableTarget
  preview?: boolean
  pinned?: boolean
  /** Changed since it was saved to the library. */
  unsaved?: boolean
  /** A saved query this tab came from. */
  saved?: string
}
export interface StacksProjectRecord { id: number, uuid: string, name: string, path: string, stacks_version?: string }
export interface About { dialect: Catalog['dialect'], version: string, encrypted: boolean | null }
export interface ColumnState { key: string, width?: number, pinned?: boolean, hidden?: boolean }
interface SavedTab { uuid: string, kind: WorkTab['kind'], title: string, target?: TableTarget & { saved?: string, preview?: boolean }, draft?: string, viewState?: Partial<TableQuery>, pinned?: boolean }
export interface SavedTablePreset {
  uuid: string
  name: string
  schema: string | null
  table: string
  columns: ColumnState[]
  sorts: TableQuery['sorts']
  filters: TableQuery['filters']
  where: string
}
interface SavedView { uuid?: string, name?: string, isDefault?: boolean, schema: string | null, table: string, columns?: ColumnState[], sorts?: TableQuery['sorts'], filters?: TableQuery['filters'], where?: string }

/** The database this window is about: its structure, the open tabs, and what is typed in them. */
export const workspaceStore = defineStore('qb-workspace', () => {
  const connection = state<ConnectionInfo | null>(null)
  const phase = state<'closed' | 'opening' | 'open' | 'failed'>('closed')
  const problem = state('')
  const about = state<About | null>(null)
  const catalog = state<Catalog | null>(null)
  const project = state<StacksProjectRecord | null>(null)
  const models = state<ProjectModelMeta[]>([])
  const modelCategories = state<Record<string, string>>({})
  const modelSections = state<Record<string, string>>({})
  const modelIcons = state<Record<string, string>>({})
  const editMode = state<'raw' | 'model'>('raw')
  const tabs = state<WorkTab[]>([])
  const active = state('')
  const splitTabId = state('')
  const favorites = state<string[]>([])
  const presets = state<SavedTablePreset[]>([])
  /** Unsaved text by tab. Not a signal: it changes with every key. */
  const drafts: Record<string, string> = {}
  const looks: Record<string, Partial<TableQuery>> = {}
  const views = new Map<string, ColumnState[]>()
  const closedTabs: { tab: WorkTab, draft: string, look: Partial<TableQuery>, index: number }[] = []
  let saving: ReturnType<typeof setTimeout> | undefined
  let opening = 0

  const viewKey = ({ schema, name }: TableTarget): string => `${schema}\n${name}`
  const tablesByKey = derived(() => {
    const map = new Map<string, CatalogTable>()
    for (const table of catalog()?.tables ?? [])
      map.set(`${table.schema}\n${table.name}`, table)
    return map
  })
  const modelsByTable = derived(() => {
    const map = new Map<string, ProjectModelMeta>()
    for (const model of models())
      map.set(model.table.toLowerCase(), model)
    return map
  })
  const tableOf = (target: TableTarget | undefined): CatalogTable | undefined => {
    if (!target)
      return undefined
    const direct = tablesByKey().get(viewKey(target))
    if (direct || target.schema)
      return direct
    const defaultSchema = catalog()?.schema ?? ''
    return defaultSchema ? tablesByKey().get(viewKey({ schema: defaultSchema, name: target.name })) : undefined
  }
  const modelOf = (tableName: string | undefined): ProjectModelMeta | undefined =>
    tableName ? modelsByTable().get(tableName.toLowerCase()) : undefined
  const activeTab = memo<WorkTab | undefined>(() => {
    const id = active()
    return id ? tabs().find(tab => tab.id === id) : undefined
  })
  const splitTab = memo<WorkTab | undefined>(() => {
    const id = splitTabId()
    if (!id || id === active())
      return undefined
    return tabs().find(tab => tab.id === id)
  })

  /** Shows the workspace as it was left at once, then connects and reads the structure again. */
  async function open(chosen: ConnectionInfo): Promise<void> {
    const turn = ++opening
    if (connection())
      await flush()
    const saved = await agent.get<{ tabs: SavedTab[], layout: { active?: string, favorites?: string[] }, catalog: Catalog | null, about: About | null, views: SavedView[] }>(`/connections/${chosen.uuid}/workspace`)
    if (turn !== opening)
      return
    for (const known of [drafts, looks]) {
      for (const id of Object.keys(known))
        delete known[id]
    }
    views.clear()
    closedTabs.length = 0
    const loadedPresets: SavedTablePreset[] = []
    for (const view of saved.views) {
      if (view.isDefault === false && view.uuid && view.name) {
        loadedPresets.push({
          uuid: view.uuid,
          name: view.name,
          schema: view.schema ?? null,
          table: view.table,
          columns: view.columns ?? [],
          sorts: view.sorts ?? [],
          filters: view.filters ?? [],
          where: view.where ?? '',
        })
      }
      else {
        views.set(viewKey({ schema: view.schema ?? '', name: view.table }), view.columns ?? [])
      }
    }
    for (const tab of saved.tabs) {
      drafts[tab.uuid] = tab.draft ?? ''
      looks[tab.uuid] = tab.viewState ?? {}
    }
    batch(() => {
      shellStore.inspected.set(null)
      shellStore.status.set({})
      changesStore.resetForConnection(chosen.uuid)
      problem.set('')
      phase.set('opening')
      about.set(saved.about)
      catalog.set(saved.catalog)
      connection.set(chosen)
      tabs.set(saved.tabs.map(({ uuid, kind, title, target, pinned }) => ({ id: uuid, kind, title, pinned, saved: target?.saved, preview: target?.preview, ...((kind === 'table' || kind === 'structure' || kind === 'key' || kind === 'item') && target ? { target: { schema: target.schema, name: target.name } } : {}) })))
      favorites.set(Array.isArray(saved.layout?.favorites) ? saved.layout.favorites.filter((item): item is string => typeof item === 'string') : [])
      presets.set(loadedPresets)
      splitTabId.set('')
      // Before connecting, so a table picked in the meantime stays in front.
      active.set(saved.tabs.some(tab => tab.uuid === saved.layout.active) ? saved.layout.active! : saved.tabs[0]?.uuid ?? '')
    })
    await connect(turn)
  }

  async function connect(turn = ++opening): Promise<void> {
    const id = connection()!.uuid
    batch(() => {
      phase.set('opening')
      problem.set('')
    })
    try {
      const opened = await agent.post<{ about: About }>(`/connections/${id}/open`)
      if (turn !== opening)
        return
      batch(() => {
        about.set(opened.about)
        phase.set('open')
      })
      await Promise.all([refresh(), loadModels(id)])
    }
    catch (error) {
      if (turn !== opening)
        return
      batch(() => {
        problem.set((error as Error).message)
        phase.set('failed')
      })
    }
  }

  /** Reads the structure again. */
  async function refresh(): Promise<void> {
    const id = connection()?.uuid
    const { catalog: fresh } = await agent.get<{ catalog: Catalog }>(`/connections/${id}/catalog`)
    if (connection()?.uuid === id)
      catalog.set(fresh)
  }

  async function loadModels(id: string): Promise<void> {
    try {
      const res = await agent.get<{ project: StacksProjectRecord | null, models: ProjectModelMeta[], categories: Record<string, string>, sections?: Record<string, string>, icons?: Record<string, string>, iconCss?: string }>(`/connections/${id}/models`)
      if (connection()?.uuid === id) {
        applyDynamicIconCss(res.iconCss ?? '')
        batch(() => {
          project.set(res.project)
          models.set(res.models ?? [])
          modelCategories.set(res.categories ?? {})
          modelSections.set(res.sections ?? {})
          modelIcons.set(res.icons ?? {})
        })
      }
    }
    catch {
      if (connection()?.uuid === id) {
        applyDynamicIconCss('')
        batch(() => {
          project.set(null)
          models.set([])
          modelCategories.set({})
          modelSections.set({})
          modelIcons.set({})
        })
      }
    }
  }

  async function leave(): Promise<void> {
    const id = connection()?.uuid
    if (!id)
      return
    opening++
    closedTabs.length = 0
    await flush()
    applyDynamicIconCss('')
    batch(() => {
      connection.set(null)
      phase.set('closed')
      active.set('')
      splitTabId.set('')
      tabs.set([])
      favorites.set([])
      presets.set([])
      catalog.set(null)
      project.set(null)
      models.set([])
      modelCategories.set({})
      modelSections.set({})
      modelIcons.set({})
      editMode.set('raw')
      shellStore.inspected.set(null)
      shellStore.status.set({})
      changesStore.resetForConnection('')
    })
    await agent.post(`/connections/${id}/close`).catch(() => {})
  }

  /** A look takes the place of the look before it. `keep` makes a tab that stays. */
  function openTable(target: TableTarget, keep = false, look: Partial<TableQuery> = {}): void {
    const engine = connection()?.engine
    const tabKind: WorkTab['kind'] = engine === 'redis' ? 'key' : engine === 'dynamodb' ? 'item' : 'table'
    const existing = Object.keys(look).length ? undefined : tabs().find(tab => tab.kind === tabKind && tab.target && viewKey(tab.target) === viewKey(target))
    if (existing) {
      if (keep)
        keepTab(existing.id)
      active.set(existing.id)
      return
    }
    const tab: WorkTab = { id: crypto.randomUUID(), kind: tabKind, title: target.name, target: { schema: target.schema, name: target.name }, preview: !keep }
    looks[tab.id] = look
    const before = tabs().findIndex(other => other.preview)
    tabs.set(before < 0 || keep ? [...tabs(), tab] : tabs().map((other, index) => index === before ? tab : other))
    active.set(tab.id)
    changed()
  }

  function newQuery(sql = '', title = '', saved?: string): void {
    const used = new Set(tabs().map(tab => tab.title))
    let number = 1
    while (used.has(`Query ${number}`))
      number++
    const tab: WorkTab = { id: crypto.randomUUID(), kind: 'query', title: title || `Query ${number}`, saved }
    drafts[tab.id] = sql
    tabs.set([...tabs(), tab])
    active.set(tab.id)
    changed()
  }

  function openQuery(query: { uuid: string, title: string, body: string }): void {
    const opened = tabs().find(tab => tab.saved === query.uuid)
    if (opened)
      active.set(opened.id)
    else
      newQuery(query.body, query.title, query.uuid)
  }

  function openStructure(target: TableTarget): void {
    const existing = tabs().find(tab => tab.kind === 'structure' && tab.target && viewKey(tab.target) === viewKey(target))
    if (existing) {
      active.set(existing.id)
      return
    }
    const tab: WorkTab = { id: crypto.randomUUID(), kind: 'structure', title: `${target.name} · Structure`, target: { schema: target.schema, name: target.name } }
    tabs.set([...tabs(), tab])
    active.set(tab.id)
    changed()
  }

  function openProcesses(): void {
    const existing = tabs().find(tab => tab.kind === 'processes')
    if (existing) {
      active.set(existing.id)
      return
    }
    const tab: WorkTab = { id: crypto.randomUUID(), kind: 'processes', title: 'Server' }
    tabs.set([...tabs(), tab])
    active.set(tab.id)
    changed()
  }

  function openDiagram(): void {
    const existing = tabs().find(tab => tab.kind === 'diagram')
    if (existing) {
      active.set(existing.id)
      return
    }
    const tab: WorkTab = { id: crypto.randomUUID(), kind: 'diagram', title: 'Diagram' }
    tabs.set([...tabs(), tab])
    active.set(tab.id)
    changed()
  }

  function openSchemaDiff(): void {
    const existing = tabs().find(tab => tab.kind === 'schema-diff')
    if (existing) {
      active.set(existing.id)
      return
    }
    const tab: WorkTab = { id: crypto.randomUUID(), kind: 'schema-diff', title: 'Schema Diff' }
    tabs.set([...tabs(), tab])
    active.set(tab.id)
    changed()
  }

  function openProjectView(kind: ProjectViewKind): void {
    const existing = tabs().find(tab => tab.kind === kind)
    if (existing) {
      active.set(existing.id)
      return
    }
    const titles: Record<ProjectViewKind, string> = {
      'migrations': 'Migrations',
      'queue': 'Queue',
      'slow-queries': 'Slow queries',
      'audit': 'Audit',
      'tinker': 'Tinker',
    }
    const tab: WorkTab = { id: crypto.randomUUID(), kind, title: titles[kind] }
    tabs.set([...tabs(), tab])
    active.set(tab.id)
    changed()
  }

  /** A query to start from, with a limit so a large table does not flood the window. */
  function startingQuery({ schema, name }: TableTarget): string {
    const structure = catalog()
    const dialect = structure?.dialect ?? 'sqlite'
    return `SELECT *\nFROM ${quoteTable({ schema: schema && schema !== structure?.schema ? schema : null, name }, dialect)}\nLIMIT 100;`
  }

  const update = (id: string, facts: Partial<WorkTab>): void => {
    tabs.set(tabs().map(tab => tab.id === id ? { ...tab, ...facts } : tab))
    changed()
  }
  const keepTab = (id: string): void => update(id, { preview: false })

  function close(id: string): void {
    const list = tabs()
    const index = list.findIndex(tab => tab.id === id)
    if (index < 0)
      return
    const closing = list[index]!
    closedTabs.push({ tab: { ...closing, preview: false }, draft: drafts[id] ?? '', look: looks[id] ? { ...looks[id] } : {}, index })
    if (closedTabs.length > 15)
      closedTabs.shift()
    const rest = list.filter(tab => tab.id !== id)
    batch(() => {
      if (active() === id)
        active.set((rest[index] ?? rest[index - 1])?.id ?? '')
      if (splitTabId() === id)
        splitTabId.set('')
      tabs.set(rest)
    })
    delete drafts[id]
    delete looks[id]
    changed()
  }

  function reopenClosed(): boolean {
    const entry = closedTabs.pop()
    if (!entry)
      return false
    const restored: WorkTab = { ...entry.tab, id: crypto.randomUUID(), preview: false }
    drafts[restored.id] = entry.draft
    looks[restored.id] = entry.look
    const list = tabs()
    const at = Math.min(entry.index, list.length)
    batch(() => {
      tabs.set([...list.slice(0, at), restored, ...list.slice(at)])
      active.set(restored.id)
    })
    changed()
    return true
  }

  const canReopenClosed = (): boolean => closedTabs.length > 0

  function duplicate(id: string): void {
    const list = tabs()
    const index = list.findIndex(tab => tab.id === id)
    if (index < 0)
      return
    const source = list[index]!
    const copy: WorkTab = {
      ...source,
      id: crypto.randomUUID(),
      title: source.kind === 'query' ? `${source.title} Copy` : source.title,
      preview: false,
      pinned: false,
      saved: undefined,
      unsaved: false,
    }
    drafts[copy.id] = drafts[id] ?? ''
    looks[copy.id] = looks[id] ? { ...looks[id] } : {}
    batch(() => {
      tabs.set([...list.slice(0, index + 1), copy, ...list.slice(index + 1)])
      active.set(copy.id)
    })
    changed()
  }

  function closeMany(ids: readonly string[]): void {
    if (!ids.length)
      return
    const drop = new Set(ids)
    const list = tabs()
    const rest = list.filter(tab => !drop.has(tab.id))
    if (rest.length === list.length)
      return
    const current = active()
    batch(() => {
      if (drop.has(current))
        active.set(rest[0]?.id ?? '')
      if (drop.has(splitTabId()))
        splitTabId.set('')
      tabs.set(rest)
    })
    for (const id of drop) {
      delete drafts[id]
      delete looks[id]
    }
    changed()
  }

  function toggleSplit(): void {
    if (splitTabId()) {
      splitTabId.set('')
      return
    }
    const other = tabs().find(tab => tab.id !== active())
    if (other) {
      splitTabId.set(other.id)
      return
    }
    const current = active()
    if (!current)
      return
    duplicate(current)
    const after = tabs()
    const created = after.find(tab => tab.id !== current)
    if (created) {
      batch(() => {
        active.set(current)
        splitTabId.set(created.id)
      })
    }
  }

  function setSplit(id: string): void {
    if (!id || id === active())
      splitTabId.set('')
    else if (tabs().some(tab => tab.id === id))
      splitTabId.set(id)
  }

  function swapSplit(): void {
    const primary = active()
    const secondary = splitTabId()
    if (!primary || !secondary || primary === secondary)
      return
    batch(() => {
      active.set(secondary)
      splitTabId.set(primary)
    })
  }

  function reorder(ids: string[]): void {
    const byId = new Map(tabs().map(tab => [tab.id, tab]))
    tabs.set(ids.map(id => byId.get(id)!).filter(Boolean))
    changed()
  }

  /** Every change is kept a moment later (flushed immediately on leave/pagehide). */
  function changed(): void {
    clearTimeout(saving)
    saving = setTimeout(() => void flush(), 1200)
  }

  const favoriteKey = ({ schema, name }: TableTarget): string => `table:${schema}:${name}`
  const isFavorite = (target: TableTarget): boolean => favorites().includes(favoriteKey(target))
  function toggleFavorite(target: TableTarget): boolean {
    const key = favoriteKey(target)
    const current = favorites()
    const exists = current.includes(key)
    favorites.set(exists ? current.filter(item => item !== key) : [...current, key])
    changed()
    return !exists
  }

  async function flush(): Promise<void> {
    clearTimeout(saving)
    const id = connection()?.uuid
    if (!id)
      return
    const kept: SavedTab[] = tabs().map(tab => ({
      uuid: tab.id,
      kind: tab.kind,
      title: tab.title,
      target: { ...(tab.target ?? { schema: '', name: '' }), ...(tab.saved ? { saved: tab.saved } : {}), ...(tab.preview ? { preview: true } : {}) },
      draft: drafts[tab.id] ?? '',
      viewState: looks[tab.id] ?? {},
      pinned: tab.pinned,
    }))
    const favs = favorites()
    await agent.put(`/connections/${id}/workspace`, { tabs: kept, layout: { active: active(), ...(favs.length ? { favorites: favs } : {}) } }).catch(error => shellStore.say(`Your tabs could not be saved. ${error.message}`))
  }

  function saveColumns(target: TableTarget, columns: ColumnState[]): void {
    views.set(viewKey(target), columns)
    void agent.put(`/connections/${connection()!.uuid}/view`, { schema: target.schema || null, table: target.name, columns, isDefault: true }).catch(() => {})
  }
  const columnsOf = (target: TableTarget): ColumnState[] => views.get(viewKey(target)) ?? []

  function presetsOf(target: TableTarget | undefined): SavedTablePreset[] {
    if (!target)
      return []
    const defaultSchema = catalog()?.schema || null
    const schema = target.schema || defaultSchema
    return presets().filter(p => p.table === target.name && (p.schema || defaultSchema) === schema)
  }

  async function savePreset(target: TableTarget, name: string, stateValue: { uuid?: string, filters: TableQuery['filters'], sorts: TableQuery['sorts'], where: string, columns?: ColumnState[] }): Promise<SavedTablePreset | null> {
    const id = connection()?.uuid
    if (!id || !name.trim())
      return null
    const { view } = await agent.put<{ view: SavedView }>(`/connections/${id}/view`, {
      ...(stateValue.uuid ? { uuid: stateValue.uuid } : {}),
      name: name.trim(),
      isDefault: false,
      schema: target.schema || catalog()?.schema || null,
      table: target.name,
      filters: stateValue.filters,
      sorts: stateValue.sorts,
      where: stateValue.where,
      columns: stateValue.columns ?? [],
    })
    if (!view?.uuid)
      return null
    const saved: SavedTablePreset = {
      uuid: view.uuid,
      name: view.name ?? name.trim(),
      schema: view.schema ?? null,
      table: view.table,
      columns: view.columns ?? [],
      sorts: view.sorts ?? [],
      filters: view.filters ?? [],
      where: view.where ?? '',
    }
    presets.set([...presets().filter(p => p.uuid !== saved.uuid), saved])
    return saved
  }

  async function deletePreset(uuid: string): Promise<void> {
    const id = connection()?.uuid
    if (!id)
      return
    await agent.put(`/connections/${id}/view`, { op: 'delete', uuid })
    presets.set(presets().filter(p => p.uuid !== uuid))
  }

  return { connection, phase, problem, about, catalog, project, models, modelCategories, modelSections, modelIcons, editMode, tabs, active, splitTabId, splitTab, toggleSplit, setSplit, swapSplit, favorites, isFavorite, toggleFavorite, presets, presetsOf, savePreset, deletePreset, drafts, looks, activeTab, tableOf, modelOf, open, connect, refresh, leave, openTable, newQuery, openQuery, openStructure, openSchemaDiff, openProcesses, openDiagram, openProjectView, startingQuery, update, keepTab, close, reopenClosed, canReopenClosed, duplicate, closeMany, reorder, changed, flush, saveColumns, columnsOf }
})

if (typeof window !== 'undefined')
  registerStoresClient({ workspaceStore })
