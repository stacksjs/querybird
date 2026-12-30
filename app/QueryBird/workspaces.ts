import type { ConnectionRow } from './connections'
import type { TabKind } from './workspace'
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

/** Changes only what is different, so a tab keeps its row for as long as it is open. */
export function saveWorkspace(connection: ConnectionRow, tabs: SavedTab[], layout: object): void {
  const workspace = Workspace.where('connection_id', connection.id).first() ?? Workspace.create({ connection_id: connection.id } as never)
  Workspace.where('id', workspace.id).update({ layout: JSON.stringify(layout), last_active_at: new Date().toISOString() } as never)
  const known = new Map(WorkspaceTab.where('workspace_id', workspace.id).get().map(tab => [tab.uuid!, tab.id]))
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
    const id = known.get(tab.uuid)
    known.delete(tab.uuid)
    if (id)
      WorkspaceTab.where('id', id).update(columns as never)
    else
      WorkspaceTab.where('id', WorkspaceTab.create({ ...columns, workspace_id: workspace.id } as never).id).update({ uuid: tab.uuid } as never)
  }
  for (const id of known.values())
    WorkspaceTab.where('id', id).delete()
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
