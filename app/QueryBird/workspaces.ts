import type { ConnectionRow } from './connections'
import type { TabKind } from './workspace'
import { transaction } from '@stacksjs/orm'
import TableView from '../Models/Desktop/TableView'
import Workspace from '../Models/Desktop/Workspace'
import WorkspaceTab from '../Models/Desktop/WorkspaceTab'

export interface SavedTab { uuid: string, kind: TabKind, title: string, target?: object, draft?: string, viewState?: object, pinned?: boolean }
export interface SavedView { schema: string | null, table: string, columns?: object[], sorts?: object[], filters?: object[] }

const read = <T>(value: unknown, otherwise: T): T => value ? JSON.parse(String(value)) as T : otherwise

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
  return TableView.where('connection_id', connection.id).get().map(view => ({
    schema: view.schema_name ?? null,
    table: view.table_name,
    columns: read(view.columns, []),
    sorts: read(view.sorts, []),
    filters: read(view.filters, []),
  }))
}

export function saveTableView(connection: ConnectionRow, view: SavedView): void {
  const columns = { columns: JSON.stringify(view.columns ?? []), sorts: JSON.stringify(view.sorts ?? []), filters: JSON.stringify(view.filters ?? []) }
  // A schema can be unnamed, and SQL never finds NULL by comparing.
  const existing = TableView.where('connection_id', connection.id).where('table_name', view.table).get().find(row => (row.schema_name ?? null) === (view.schema ?? null))
  if (existing)
    TableView.where('id', existing.id).update(columns as never)
  else
    TableView.create({ ...columns, schema_name: view.schema ?? undefined, table_name: view.table, name: 'Default', is_default: true, connection_id: connection.id } as never)
}
