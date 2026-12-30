import type { Catalog } from 'bun-query-builder/inspect'
import type { Environment } from '../../app/QueryBird/connection'
import type { ConnectionInfo, SavedQueryInfo } from '../stores/connections'
import { FRAMEWORK_TABLES, TRAIT_TABLES } from '../../app/QueryBird/stacks/models'
import { ENVIRONMENT_ICONS, ENVIRONMENT_NAMES } from './places'

export interface TreeItem { id: string, label: string, icon: string, count?: number, hint?: string, muted?: boolean, value: { kind: 'table' | 'query' | 'environment' | 'project', schema?: string, name: string } }
export interface TreeGroup { id: string, label: string, expanded?: boolean, items: TreeItem[] }

const isView = (kind: string): boolean => kind === 'view' || kind === 'materialized-view'
export const iconOfTable = (kind: string): string => isView(kind) ? 'i-hugeicons-view' : 'i-hugeicons-layout-table-01'
export const tableId = (schema: string, name: string): string => `table:${schema}:${name}`

export interface ProjectSidebarMeta {
  isStacksProject: boolean
  categories?: Record<string, string>
}

function categoryOf(name: string, categories?: Record<string, string>): 'app' | 'trait' | 'framework' {
  const lower = name.toLowerCase()
  const explicit = categories?.[lower]
  if (explicit === 'trait' || explicit === 'framework' || explicit === 'app')
    return explicit
  if (TRAIT_TABLES.has(lower))
    return 'trait'
  if (FRAMEWORK_TABLES.has(lower))
    return 'framework'
  return 'app'
}

/** The sidebar of an open database: tables, views, Stacks project views, and saved queries. */
export function databaseGroups(catalog: Catalog | null, queries: SavedQueryInfo[], project?: ProjectSidebarMeta): TreeGroup[] {
  const groups: TreeGroup[] = []
  const tables = catalog?.tables ?? []
  const main = catalog?.schema ?? tables[0]?.schema ?? ''
  const schemas = [...new Set(tables.map(table => table.schema))].sort((one, other) => Number(other === main) - Number(one === main) || one.localeCompare(other))

  if (project?.isStacksProject) {
    const mainTables = tables.filter(t => t.schema === main && !isView(t.kind))
    const appItems: TreeItem[] = []
    const traitItems: TreeItem[] = []
    const frameworkItems: TreeItem[] = []
    for (const { name, kind, rows } of mainTables) {
      const item: TreeItem = {
        id: tableId(main, name),
        label: name,
        icon: iconOfTable(kind),
        ...(rows === null ? {} : { count: rows }),
        value: { kind: 'table', schema: main, name },
      }
      const cat = categoryOf(name, project.categories)
      if (cat === 'trait')
        traitItems.push(item)
      else if (cat === 'framework')
        frameworkItems.push(item)
      else
        appItems.push(item)
    }
    if (appItems.length)
      groups.push({ id: 'stacks:app', label: 'App tables', expanded: true, items: appItems })
    if (traitItems.length)
      groups.push({ id: 'stacks:traits', label: 'Traits', expanded: false, items: traitItems })
    if (frameworkItems.length)
      groups.push({ id: 'stacks:framework', label: 'Framework', expanded: false, items: frameworkItems })

    const mainViews = tables.filter(t => t.schema === main && isView(t.kind)).map(({ name, kind, rows }) => ({
      id: tableId(main, name),
      label: name,
      icon: iconOfTable(kind),
      ...(rows === null ? {} : { count: rows }),
      value: { kind: 'table' as const, schema: main, name },
    }))
    if (mainViews.length)
      groups.push({ id: `Views:${main}`, label: 'Views', expanded: true, items: mainViews })

    for (const schema of schemas.filter(s => s !== main)) {
      const items = tables.filter(t => t.schema === schema).map(({ name, kind, rows }) => ({
        id: tableId(schema, name),
        label: name,
        icon: iconOfTable(kind),
        ...(rows === null ? {} : { count: rows }),
        value: { kind: 'table' as const, schema, name },
      }))
      if (items.length)
        groups.push({ id: `Tables:${schema}`, label: `${schema} tables`, expanded: false, items })
    }

    groups.push({
      id: 'stacks:project',
      label: 'Project',
      expanded: true,
      items: [
        { id: 'project:migrations', label: 'Migrations', icon: 'i-hugeicons-git-branch', value: { kind: 'project', name: 'migrations' } },
        { id: 'project:queue', label: 'Queue', icon: 'i-hugeicons-queue-01', value: { kind: 'project', name: 'queue' } },
        { id: 'project:slow-queries', label: 'Slow queries', icon: 'i-hugeicons-timer-02', value: { kind: 'project', name: 'slow-queries' } },
        { id: 'project:audit', label: 'Audit', icon: 'i-hugeicons-clock-01', value: { kind: 'project', name: 'audit' } },
        { id: 'project:tinker', label: 'Tinker', icon: 'i-hugeicons-command-line', value: { kind: 'project', name: 'tinker' } },
      ],
    })
  }
  else {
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
