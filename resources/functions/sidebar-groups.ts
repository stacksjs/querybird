import type { Catalog } from 'bun-query-builder/inspect'
import type { Environment } from '../../app/QueryBird/connection'
import type { ConnectionGroupInfo, ConnectionInfo, QueryFolderInfo, SavedQueryInfo } from '../stores/connections'
import { FRAMEWORK_TABLES, TRAIT_TABLES } from '../../app/QueryBird/stacks/model-rules'
import { ENVIRONMENT_ICONS, ENVIRONMENT_NAMES } from './places'

export interface TreeItem { id: string, label: string, icon: string, count?: number, hint?: string, muted?: boolean, value: { kind: 'table' | 'query' | 'routine' | 'environment' | 'group' | 'project', schema?: string, name: string } }
export interface TreeGroup { id: string, label: string, expanded?: boolean, items: TreeItem[] }

const isView = (kind: string): boolean => kind === 'view' || kind === 'materialized-view'
export const iconOfTable = (kind: string): string => isView(kind) ? 'i-hugeicons-view' : 'i-hugeicons-layout-table-01'
export const tableId = (schema: string, name: string): string => `table:${schema}:${name}`

export interface ProjectSidebarMeta {
  isStacksProject: boolean
  categories?: Record<string, string>
  sections?: Record<string, string>
  icons?: Record<string, string>
  favorites?: readonly string[]
  queryFolders?: readonly QueryFolderInfo[]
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

  // Single-pass O(Tables) bucketing by schema and view vs table.
  const tablesBySchema = new Map<string, TreeItem[]>()
  const viewsBySchema = new Map<string, TreeItem[]>()
  const itemsById = new Map<string, TreeItem>()
  const schemaSet = new Set<string>()
  for (const { schema, name, kind, rows } of tables) {
    schemaSet.add(schema)
    const id = tableId(schema, name)
    const item: TreeItem = {
      id,
      label: name,
      icon: project?.icons?.[name.toLowerCase()] ?? iconOfTable(kind),
      ...(rows === null ? {} : { count: rows }),
      value: { kind: 'table', schema, name },
    }
    itemsById.set(id, item)
    const bucket = isView(kind) ? viewsBySchema : tablesBySchema
    let list = bucket.get(schema)
    if (!list) {
      list = []
      bucket.set(schema, list)
    }
    list.push(item)
  }

  if (project?.favorites?.length) {
    const favoriteItems: TreeItem[] = []
    for (const favId of project.favorites) {
      const found = itemsById.get(favId)
      if (found)
        favoriteItems.push({ ...found, id: `fav:${favId}`, icon: 'i-hugeicons-star' })
    }
    if (favoriteItems.length)
      groups.push({ id: 'favorites', label: 'Favorites', expanded: true, items: favoriteItems })
  }

  const schemas = [...schemaSet].sort((one, other) => Number(other === main) - Number(one === main) || one.localeCompare(other))

  if (project?.isStacksProject) {
    const appItems: TreeItem[] = []
    const sectioned = new Map<string, TreeItem[]>()
    const traitItems: TreeItem[] = []
    const frameworkItems: TreeItem[] = []
    for (const item of tablesBySchema.get(main) ?? []) {
      const cat = categoryOf(item.label, project.categories)
      if (cat === 'trait') {
        traitItems.push(item)
      }
      else if (cat === 'framework') {
        frameworkItems.push(item)
      }
      else {
        const section = project.sections?.[item.label.toLowerCase()]?.trim()
        if (section) {
          let list = sectioned.get(section)
          if (!list) {
            list = []
            sectioned.set(section, list)
          }
          list.push(item)
        }
        else {
          appItems.push(item)
        }
      }
    }
    for (const [sectionName, items] of sectioned)
      groups.push({ id: `stacks:section:${sectionName.toLowerCase()}`, label: sectionName, expanded: true, items })
    if (appItems.length)
      groups.push({ id: 'stacks:app', label: sectioned.size ? 'Other tables' : 'App tables', expanded: true, items: appItems })
    if (traitItems.length)
      groups.push({ id: 'stacks:traits', label: 'Traits', expanded: false, items: traitItems })
    if (frameworkItems.length)
      groups.push({ id: 'stacks:framework', label: 'Framework', expanded: false, items: frameworkItems })

    const mainViews = viewsBySchema.get(main)
    if (mainViews?.length)
      groups.push({ id: `Views:${main}`, label: 'Views', expanded: true, items: mainViews })

    for (const schema of schemas) {
      if (schema === main)
        continue
      const items = [...(tablesBySchema.get(schema) ?? []), ...(viewsBySchema.get(schema) ?? [])]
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
      const schemaTables = tablesBySchema.get(schema)
      if (schemaTables?.length)
        groups.push({ id: `Tables:${schema}`, label: schema === main ? 'Tables' : `${schema} tables`, expanded: schema === main, items: schemaTables })
      const schemaViews = viewsBySchema.get(schema)
      if (schemaViews?.length)
        groups.push({ id: `Views:${schema}`, label: schema === main ? 'Views' : `${schema} views`, expanded: schema === main, items: schemaViews })
    }
  }

  const routines = catalog?.routines ?? []
  if (routines.length) {
    groups.push({
      id: 'routines',
      label: 'Functions & Procedures',
      expanded: false,
      items: routines.map(routine => ({
        id: `routine:${routine.schema}:${routine.name}`,
        label: routine.name,
        icon: 'i-hugeicons-function',
        hint: routine.kind,
        value: { kind: 'routine', schema: routine.schema, name: routine.name },
      })),
    })
  }

  if (queries.length) {
    const sortQueries = (list: SavedQueryInfo[]): SavedQueryInfo[] =>
      [...list].sort((one, other) => Number(Boolean(other.favorite)) - Number(Boolean(one.favorite)) || one.title.localeCompare(other.title))
    const toItem = ({ uuid, title, favorite }: SavedQueryInfo): TreeItem => ({
      id: `query:${uuid}`,
      label: title,
      icon: favorite ? 'i-hugeicons-star' : 'i-hugeicons-source-code',
      value: { kind: 'query', name: uuid },
    })
    const qFolders = project?.queryFolders ?? []
    const folderIds = new Set(qFolders.map(f => f.id))
    const ungrouped = sortQueries(queries.filter(q => !q.query_folder_id || !folderIds.has(q.query_folder_id)))
    if (ungrouped.length)
      groups.push({ id: 'queries', label: 'Saved queries', expanded: true, items: ungrouped.map(toItem) })
    for (const folder of qFolders) {
      const inFolder = sortQueries(queries.filter(q => q.query_folder_id === folder.id))
      if (inFolder.length)
        groups.push({ id: `qfolder:${folder.id}`, label: folder.name, expanded: true, items: inFolder.map(toItem) })
    }
  }
  return groups
}

/** Filters sidebar groups in place by space-separated search terms, auto-expanding matching groups. */
export function filterTreeGroups(groups: TreeGroup[], rawQuery: string): TreeGroup[] {
  const words = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length)
    return groups
  const filtered: TreeGroup[] = []
  for (const group of groups) {
    const items = group.items.filter((item) => {
      const text = `${item.label} ${item.value.schema ?? ''}`.toLowerCase()
      return words.every(word => text.includes(word))
    })
    if (items.length)
      filtered.push({ ...group, expanded: true, items })
  }
  return filtered
}

/** The sidebar before a database is open: environments and user-defined connection groups. */
export function connectionGroups(connections: ConnectionInfo[], folders: ConnectionGroupInfo[] = []): TreeGroup[] {
  const item = (id: Environment | 'all', label: string, icon: string, count: number): TreeItem => ({ id: `environment:${id}`, label, icon, count, value: { kind: 'environment', name: id } })
  const used = (Object.keys(ENVIRONMENT_NAMES) as Environment[]).map(name => [name, connections.filter(connection => connection.environment === name).length] as const).filter(([, count]) => count > 0)
  const result: TreeGroup[] = [{
    id: 'connections',
    label: 'Connections',
    expanded: true,
    items: [item('all', 'All', 'i-hugeicons-database', connections.length), ...used.map(([name, count]) => item(name, ENVIRONMENT_NAMES[name], ENVIRONMENT_ICONS[name], count))],
  }]
  if (folders.length) {
    result.push({
      id: 'groups',
      label: 'Groups',
      expanded: true,
      items: folders.map(group => ({
        id: `group:${group.id}`,
        label: group.name,
        icon: 'i-hugeicons-folder-01',
        count: connections.filter(c => c.connection_group_id === group.id).length,
        value: { kind: 'group', name: String(group.id) },
      })),
    })
  }
  return result
}
