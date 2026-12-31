import type { ConnectionRow } from './connections'
import type { TabKind } from './workspace'
import { transaction } from '@stacksjs/orm'
import TableView from '../Models/Desktop/TableView'
import Workspace from '../Models/Desktop/Workspace'
import WorkspaceTab from '../Models/Desktop/WorkspaceTab'

export interface SavedTab { uuid: string, kind: TabKind, title: string, target?: object, draft?: string, viewState?: object, pinned?: boolean }
export interface SavedView {
  uuid?: string
  name?: string
  isDefault?: boolean
  schema: string | null
  table: string
  columns?: object[]
  sorts?: object[]
  filters?: object[]
  where?: string
}

const read = <T>(value: unknown, otherwise: T): T => value ? JSON.parse(String(value)) as T : otherwise

export function unpackFilters(raw: unknown): { filters: object[], where: string } {
  const parsed = read<object[] | { items?: object[], where?: string }>(raw, [])
  if (Array.isArray(parsed))
    return { filters: parsed, where: '' }
  return {
    filters: Array.isArray(parsed?.items) ? parsed.items : [],
    where: typeof parsed?.where === 'string' ? parsed.where : '',
  }
}

export function packFilters(filters?: object[], where?: string): string {
  const cleanWhere = where?.trim() ?? ''
  if (!cleanWhere)
    return JSON.stringify(filters ?? [])
  return JSON.stringify({ items: filters ?? [], where: cleanWhere })
}

export function restoreWorkspace(connection: ConnectionRow): { tabs: SavedTab[], layout: object } {
  const workspace = Workspace.where('connection_id', connection.id).first()
  if (!workspace)
    return { tabs: [], layout: {} }
  const tabs = WorkspaceTab.where('workspace_id', workspace.id).orderBy('position').get().map(tab => ({
    uuid: tab.uuid!,
    kind: tab.kind,
    title: tab.title,
    target: read(tab.target, {}),
    draft: tab.draft ?? '',
    viewState: read(tab.view_state, {}),
    pinned: Boolean(tab.pinned),
  }))
  return { tabs, layout: read(workspace.layout, {}) }
}

/** Changes only what is different inside a single SQLite transaction, avoiding N+1 commits. */
export function saveWorkspace(connection: ConnectionRow, tabs: SavedTab[], layout: object): void {
  transaction(() => {
    const workspace = Workspace.where('connection_id', connection.id).first() ?? Workspace.create({ connection_id: connection.id } as never)
    const layoutJson = JSON.stringify(layout)
    if (String(workspace.layout ?? '') !== layoutJson)
      Workspace.where('id', workspace.id).update({ layout: layoutJson, last_active_at: new Date().toISOString() } as never)

    const existingTabs = WorkspaceTab.where('workspace_id', workspace.id).get()
    const known = new Map(existingTabs.map(tab => [tab.uuid!, tab]))
    for (const [position, tab] of tabs.entries()) {
      const columns = {
        kind: tab.kind,
        title: tab.title.slice(0, 255) || 'Untitled',
        target: JSON.stringify(tab.target ?? {}),
        draft: tab.draft ?? '',
        view_state: JSON.stringify(tab.viewState ?? {}),
        pinned: Boolean(tab.pinned),
        position,
      }
      const prev = known.get(tab.uuid)
      known.delete(tab.uuid)
      if (prev) {
        const unchanged = prev.kind === columns.kind
          && prev.title === columns.title
          && String(prev.target ?? '{}') === columns.target
          && String(prev.draft ?? '') === columns.draft
          && String(prev.view_state ?? '{}') === columns.view_state
          && Boolean(prev.pinned) === columns.pinned
          && Number(prev.position) === columns.position
        if (!unchanged)
          WorkspaceTab.where('id', prev.id).update(columns as never)
      }
      else {
        const created = WorkspaceTab.create({ ...columns, uuid: tab.uuid, workspace_id: workspace.id } as never)
        if (created.uuid !== tab.uuid)
          WorkspaceTab.where('id', created.id).update({ uuid: tab.uuid } as never)
      }
    }
    const removedIds = [...known.values()].map(prev => prev.id)
    if (removedIds.length)
      WorkspaceTab.whereIn('id', removedIds).delete()
  })
}

export function tableViews(connection: ConnectionRow): SavedView[] {
  return TableView.where('connection_id', connection.id).get().map((view) => {
    const { filters, where } = unpackFilters(view.filters)
    return {
      uuid: view.uuid ?? undefined,
      name: view.name ?? 'Default',
      isDefault: Boolean(view.is_default),
      schema: view.schema_name ?? null,
      table: view.table_name,
      columns: read(view.columns, []),
      sorts: read(view.sorts, []),
      filters,
      ...(where ? { where } : {}),
    }
  })
}

export function saveTableView(connection: ConnectionRow, view: SavedView): SavedView {
  const isDefault = view.isDefault === true || (view.isDefault !== false && (!view.name || view.name === 'Default'))
  const name = isDefault ? 'Default' : String(view.name ?? '').trim().slice(0, 120) || 'Saved view'
  const columns = {
    name,
    is_default: isDefault,
    columns: JSON.stringify(view.columns ?? []),
    sorts: JSON.stringify(view.sorts ?? []),
    filters: packFilters(view.filters, view.where),
  }
  // A schema can be unnamed, and SQL never finds NULL by comparing.
  const rows = TableView.where('connection_id', connection.id).where('table_name', view.table).get()
  const existing = (view.uuid ? rows.find(row => row.uuid === view.uuid && !row.is_default) : undefined)
    ?? rows.find(row => (row.schema_name ?? null) === (view.schema ?? null) && (isDefault ? Boolean(row.is_default) : (!row.is_default && row.name === name)))
  if (existing) {
    TableView.where('id', existing.id).update(columns as never)
    return {
      uuid: existing.uuid ?? undefined,
      name,
      isDefault,
      schema: view.schema ?? null,
      table: view.table,
      columns: view.columns ?? [],
      sorts: view.sorts ?? [],
      filters: view.filters ?? [],
      ...(view.where?.trim() ? { where: view.where.trim() } : {}),
    }
  }
  const created = TableView.create({ ...columns, schema_name: view.schema ?? undefined, table_name: view.table, connection_id: connection.id } as never)
  return {
    uuid: created.uuid ?? undefined,
    name,
    isDefault,
    schema: view.schema ?? null,
    table: view.table,
    columns: view.columns ?? [],
    sorts: view.sorts ?? [],
    filters: view.filters ?? [],
    ...(view.where?.trim() ? { where: view.where.trim() } : {}),
  }
}

export function deleteTableView(connection: ConnectionRow, uuid: string): boolean {
  const existing = TableView.where('connection_id', connection.id).where('uuid', uuid).first()
  if (!existing)
    return false
  TableView.where('id', existing.id).delete()
  return true
}
