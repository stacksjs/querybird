import type { AccessMode, Engine, Environment } from '../../app/QueryBird/connection'
import { batch, defineStore, registerStoresClient, state } from '@stacksjs/stx'
import { agent } from '../functions/agent-client'
import { broadcastSync } from '../functions/desktop-bridge'

export interface ConnectionInfo {
  uuid: string
  name: string
  engine: Engine
  host?: string
  port?: number
  username?: string
  database?: string
  file_path?: string
  tls_mode: 'off' | 'prefer' | 'require' | 'verify'
  environment: Environment
  access_mode: AccessMode
  ai_access?: 'off' | 'schema' | 'rows'
  mcp_access?: 'off' | 'read' | 'write'
  color?: string
  ssh_profile_id?: number | null
  stacks_project_id?: number | null
  connection_group_id?: number | null
  position?: number
  last_opened_at?: string
  open?: boolean
}
export interface ConnectionGroupInfo {
  id: number
  uuid: string
  name: string
  color?: string | null
  position?: number
}
export interface SavedQueryInfo { uuid: string, title: string, body: string, engine?: string, favorite?: boolean, query_folder_id?: number | null }
export interface QueryFolderInfo { id: number, uuid: string, name: string, position?: number }
export interface DiscoveredProjectInfo {
  path: string
  name: string
  stacksVersion?: string
  modelCount: number
  connections: { name: string, engine: Engine, isDefault: boolean, environment?: Environment, filePath?: string, host?: string, database?: string }[]
  saved?: { id: number, path: string } | null
}
export interface SyncStacksSummary {
  scannedProjects: number
  syncedProjects: number
  createdConnections: number
  linkedConnections: number
  skippedConnections: number
  totalConnections: number
}
export interface ConnectionHealthInfo {
  ok: boolean
  uuid: string
  name: string
  engine: string
  latencyMs: number
  version?: string
  encrypted?: boolean | null
  tableCount?: number
  viewCount?: number
  totalRows?: number
  integrity?: string | null
  modelCount?: number
  missingModelTables?: string[]
  issues: string[]
  error?: string
  checkedAt: string
}
export interface SshProfileInfo {
  id: number
  uuid: string
  name: string
  host: string
  port: number
  user: string
  auth: 'agent' | 'key' | 'password'
  identity_file?: string
  jump_host?: string
}

export const connectionsStore = defineStore('qb-connections', () => {
  const list = state<ConnectionInfo[]>([])
  const groups = state<ConnectionGroupInfo[]>([])
  const queries = state<SavedQueryInfo[]>([])
  const queryFolders = state<QueryFolderInfo[]>([])
  const projects = state<DiscoveredProjectInfo[]>([])
  const sshProfiles = state<SshProfileInfo[]>([])
  const health = state<Record<string, ConnectionHealthInfo>>({})
  const syncing = state(false)
  const checkingIds = state<Record<string, boolean>>({})
  const checkProgress = state<{ done: number, total: number } | null>(null)
  const loaded = state(false)

  async function loadConnections(): Promise<void> {
    const res = await agent.get<{ connections: ConnectionInfo[], groups?: ConnectionGroupInfo[] }>('/connections')
    batch(() => {
      list.set(res.connections)
      if (Array.isArray(res.groups))
        groups.set(res.groups)
    })
  }

  async function loadQueries(): Promise<void> {
    const library = await agent.get<{ queries: SavedQueryInfo[], folders?: QueryFolderInfo[] }>('/queries')
    batch(() => {
      queries.set(library.queries)
      if (Array.isArray(library.folders))
        queryFolders.set(library.folders)
    })
  }

  async function loadProjects(): Promise<void> {
    const projRes = await agent.get<{ projects: DiscoveredProjectInfo[] }>('/projects').catch(() => ({ projects: [] }))
    projects.set(projRes.projects ?? [])
  }

  async function loadSshProfiles(): Promise<void> {
    const sshRes = await agent.get<{ profiles: SshProfileInfo[] }>('/ssh').catch(() => ({ profiles: [] }))
    sshProfiles.set(sshRes.profiles ?? [])
  }

  async function load(): Promise<void> {
    const [connRes, library, projRes, sshRes] = await Promise.all([
      agent.get<{ connections: ConnectionInfo[], groups?: ConnectionGroupInfo[] }>('/connections'),
      agent.get<{ queries: SavedQueryInfo[], folders?: QueryFolderInfo[] }>('/queries'),
      agent.get<{ projects: DiscoveredProjectInfo[] }>('/projects').catch(() => ({ projects: [] })),
      agent.get<{ profiles: SshProfileInfo[] }>('/ssh').catch(() => ({ profiles: [] })),
    ])
    batch(() => {
      list.set(connRes.connections)
      groups.set(connRes.groups ?? [])
      queries.set(library.queries)
      queryFolders.set(library.folders ?? [])
      projects.set(projRes.projects ?? [])
      sshProfiles.set(sshRes.profiles ?? [])
      loaded.set(true)
    })
  }

  async function saveGroup(body: { uuid?: string, name: string, color?: string | null }): Promise<ConnectionGroupInfo> {
    const res = await agent.post<{ group: ConnectionGroupInfo }>('/groups', { op: 'save', ...body })
    await loadConnections()
    broadcastSync('connections')
    return res.group
  }

  async function removeGroup(uuid: string): Promise<void> {
    await agent.post('/groups', { op: 'delete', uuid })
    await loadConnections()
    broadcastSync('connections')
  }

  async function assignGroup(connectionId: string, groupId: number | null): Promise<void> {
    await agent.post('/groups', { op: 'assign', connectionId, groupId })
    await loadConnections()
    broadcastSync('connections')
  }

  async function reorderConnections(order: string[]): Promise<void> {
    if (!order.length)
      return
    const byId = new Map(list().map(c => [c.uuid, c]))
    const ordered: ConnectionInfo[] = []
    const seen = new Set<string>()
    for (const uuid of order) {
      const found = byId.get(uuid)
      if (found && !seen.has(uuid)) {
        seen.add(uuid)
        ordered.push({ ...found, position: ordered.length })
      }
    }
    for (const conn of list()) {
      if (!seen.has(conn.uuid))
        ordered.push({ ...conn, position: ordered.length })
    }
    list.set(ordered)
    await agent.post('/connections/reorder', { order: ordered.map(c => c.uuid) })
    broadcastSync('connections')
  }

  async function openProject(path: string, connectionName?: string): Promise<ConnectionInfo> {
    const res = await agent.post<{ connection: ConnectionInfo }>('/projects/open', { path, ...(connectionName ? { connectionName } : {}) })
    await Promise.all([loadConnections(), loadProjects()])
    broadcastSync('connections')
    return res.connection
  }

  async function syncStacksApps(force = false): Promise<SyncStacksSummary> {
    syncing.set(true)
    try {
      const summary = await agent.post<SyncStacksSummary>('/projects/sync', { force })
      await Promise.all([loadConnections(), loadProjects()])
      if (summary.createdConnections > 0 || summary.linkedConnections > 0)
        broadcastSync('connections')
      return summary
    }
    finally {
      syncing.set(false)
    }
  }

  async function checkConnection(uuid: string): Promise<ConnectionHealthInfo> {
    checkingIds.set({ ...checkingIds(), [uuid]: true })
    try {
      const res = await agent.post<ConnectionHealthInfo>(`/connections/${uuid}/check`, {})
      health.set({ ...health(), [uuid]: res })
      return res
    }
    catch (error) {
      const failed: ConnectionHealthInfo = {
        ok: false,
        uuid,
        name: list().find(c => c.uuid === uuid)?.name ?? uuid,
        engine: list().find(c => c.uuid === uuid)?.engine ?? 'sqlite',
        latencyMs: 0,
        issues: [(error as Error).message || 'Check failed'],
        error: (error as Error).message || 'Check failed',
        checkedAt: new Date().toISOString(),
      }
      health.set({ ...health(), [uuid]: failed })
      return failed
    }
    finally {
      const next = { ...checkingIds() }
      delete next[uuid]
      checkingIds.set(next)
    }
  }

  async function checkAllConnections(uuids: string[]): Promise<{ ok: number, warn: number, fail: number }> {
    if (!uuids.length)
      return { ok: 0, warn: 0, fail: 0 }
    let ok = 0
    let warn = 0
    let fail = 0
    let cursor = 0
    let done = 0
    checkProgress.set({ done: 0, total: uuids.length })
    const worker = async (): Promise<void> => {
      while (cursor < uuids.length) {
        const id = uuids[cursor++]!
        const res = await checkConnection(id)
        if (!res.ok)
          fail++
        else if (res.issues.length > 0)
          warn++
        else
          ok++
        done++
        checkProgress.set({ done, total: uuids.length })
      }
    }
    const workers = Array.from({ length: Math.min(2, uuids.length) }, () => worker())
    try {
      await Promise.all(workers)
      return { ok, warn, fail }
    }
    finally {
      checkProgress.set(null)
    }
  }

  async function saveSshProfile(body: Record<string, unknown>): Promise<SshProfileInfo> {
    const res = await agent.post<{ profile: SshProfileInfo }>('/ssh', body)
    await loadSshProfiles()
    broadcastSync('connections')
    return res.profile
  }

  async function removeSshProfile(uuid: string): Promise<void> {
    await agent.delete(`/ssh/${uuid}`)
    await loadSshProfiles()
    broadcastSync('connections')
  }

  async function save(form: Record<string, unknown>, id?: string): Promise<ConnectionInfo> {
    const { connection } = id
      ? await agent.patch<{ connection: ConnectionInfo }>(`/connections/${id}`, form)
      : await agent.post<{ connection: ConnectionInfo }>('/connections', form)
    await loadConnections()
    broadcastSync('connections')
    return connection
  }

  async function remove(id: string): Promise<void> {
    await agent.delete(`/connections/${id}`)
    await loadConnections()
    broadcastSync('connections')
  }

  async function saveQuery(query: { id?: string, title: string, body: string, connection?: string, favorite?: boolean, folderId?: number | null }): Promise<SavedQueryInfo> {
    const saved = await agent.post<{ query: SavedQueryInfo }>('/queries', query)
    await loadQueries()
    broadcastSync('queries')
    return saved.query
  }

  async function saveQueryFolder(body: { uuid?: string, name: string }): Promise<QueryFolderInfo> {
    const res = await agent.post<{ folder: QueryFolderInfo }>('/queries/folders', { op: 'save', ...body })
    await loadQueries()
    broadcastSync('queries')
    return res.folder
  }

  async function removeQueryFolder(uuid: string): Promise<void> {
    await agent.post('/queries/folders', { op: 'delete', uuid })
    await loadQueries()
    broadcastSync('queries')
  }

  async function removeQuery(id: string): Promise<void> {
    await agent.delete(`/queries/${id}`)
    await loadQueries()
    broadcastSync('queries')
  }

  return { list, groups, queries, queryFolders, projects, sshProfiles, health, syncing, checkingIds, checkProgress, loaded, load, loadConnections, loadQueries, loadProjects, loadSshProfiles, saveGroup, removeGroup, assignGroup, reorderConnections, openProject, syncStacksApps, checkConnection, checkAllConnections, saveSshProfile, removeSshProfile, save, remove, saveQuery, saveQueryFolder, removeQueryFolder, removeQuery }
})

if (typeof window !== 'undefined')
  registerStoresClient({ connectionsStore })
