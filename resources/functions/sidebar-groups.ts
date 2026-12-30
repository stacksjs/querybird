import type { Catalog } from 'bun-query-builder/inspect'
import type { Environment } from '../../app/QueryBird/connection'
import type { ConnectionInfo, SavedQueryInfo } from '../stores/connections'
import { ENVIRONMENT_ICONS, ENVIRONMENT_NAMES } from './places'

export interface TreeItem { id: string, label: string, icon: string, count?: number, hint?: string, muted?: boolean, value: { kind: 'table' | 'query' | 'environment', schema?: string, name: string } }
export interface TreeGroup { id: string, label: string, expanded?: boolean, items: TreeItem[] }

const isView = (kind: string): boolean => kind === 'view' || kind === 'materialized-view'
export const iconOfTable = (kind: string): string => isView(kind) ? 'i-hugeicons-view' : 'i-hugeicons-layout-table-01'
export const tableId = (schema: string, name: string): string => `table:${schema}:${name}`

/** The sidebar of an open database: tables, views and saved queries. Each further schema has a group of its own. */
export function databaseGroups(catalog: Catalog | null, queries: SavedQueryInfo[]): TreeGroup[] {
  const groups: TreeGroup[] = []
  const tables = catalog?.tables ?? []
  const main = catalog?.schema ?? tables[0]?.schema ?? ''
  const schemas = [...new Set(tables.map(table => table.schema))].sort((one, other) => Number(other === main) - Number(one === main) || one.localeCompare(other))
  for (const schema of schemas) {
    for (const [views, label] of [[false, 'Tables'], [true, 'Views']] as const) {
      const items = tables.filter(table => table.schema === schema && isView(table.kind) === views).map(({ name, kind, rows }) => ({
        id: tableId(schema, name),
        label: name,
        icon: iconOfTable(kind),
        ...(rows === null ? {} : { count: rows }),
        value: { kind: 'table' as const, schema, name },
      }))
      if (items.length)
        groups.push({ id: `${label}:${schema}`, label: schema === main ? label : `${schema} ${label.toLowerCase()}`, expanded: schema === main, items })
    }
  }
  if (queries.length) {
    const ordered = [...queries].sort((one, other) => Number(Boolean(other.favorite)) - Number(Boolean(one.favorite)) || one.title.localeCompare(other.title))
    groups.push({ id: 'queries', label: 'Saved queries', expanded: true, items: ordered.map(({ uuid, title, favorite }) => ({ id: `query:${uuid}`, label: title, icon: favorite ? 'i-hugeicons-star' : 'i-hugeicons-source-code', value: { kind: 'query', name: uuid } })) })
  }
  return groups
}

/** The sidebar before a database is open: which connections to list. */
export function connectionGroups(connections: ConnectionInfo[]): TreeGroup[] {
  const item = (id: Environment | 'all', label: string, icon: string, count: number): TreeItem => ({ id: `environment:${id}`, label, icon, count, value: { kind: 'environment', name: id } })
  const used = (Object.keys(ENVIRONMENT_NAMES) as Environment[]).map(name => [name, connections.filter(connection => connection.environment === name).length] as const).filter(([, count]) => count > 0)
  return [{
    id: 'connections',
    label: 'Connections',
    expanded: true,
    items: [item('all', 'All', 'i-hugeicons-database', connections.length), ...used.map(([name, count]) => item(name, ENVIRONMENT_NAMES[name], ENVIRONMENT_ICONS[name], count))],
  }]
}
