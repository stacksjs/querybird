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
export interface SavedQueryInfo { uuid: string, title: string, body: string, engine?: string, favorite?: boolean }
export interface DiscoveredProjectInfo {
  path: string
  name: string
  stacksVersion?: string
  modelCount: number
  connections: { name: string, engine: Engine, isDefault: boolean, filePath?: string, host?: string, database?: string }[]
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
  const projects = state<DiscoveredProjectInfo[]>([])
  const sshProfiles = state<SshProfileInfo[]>([])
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
    const library = await agent.get<{ queries: SavedQueryInfo[] }>('/queries')
    queries.set(library.queries)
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
      agent.get<{ queries: SavedQueryInfo[] }>('/queries'),
      agent.get<{ projects: DiscoveredProjectInfo[] }>('/projects').catch(() => ({ projects: [] })),
      agent.get<{ profiles: SshProfileInfo[] }>('/ssh').catch(() => ({ profiles: [] })),
    ])
    batch(() => {
      list.set(connRes.connections)
      groups.set(connRes.groups ?? [])
      queries.set(library.queries)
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

  async function openProject(path: string, connectionName?: string): Promise<ConnectionInfo> {
    const res = await agent.post<{ connection: ConnectionInfo }>('/projects/open', { path, ...(connectionName ? { connectionName } : {}) })
    await Promise.all([loadConnections(), loadProjects()])
    broadcastSync('connections')
    return res.connection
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

  async function saveQuery(query: { id?: string, title: string, body: string, connection?: string, favorite?: boolean }): Promise<SavedQueryInfo> {
    const saved = await agent.post<{ query: SavedQueryInfo }>('/queries', query)
    await loadQueries()
    broadcastSync('queries')
    return saved.query
  }

  async function removeQuery(id: string): Promise<void> {
    await agent.delete(`/queries/${id}`)
    await loadQueries()
    broadcastSync('queries')
  }

  return { list, groups, queries, projects, sshProfiles, loaded, load, loadConnections, loadQueries, loadProjects, loadSshProfiles, saveGroup, removeGroup, assignGroup, openProject, saveSshProfile, removeSshProfile, save, remove, saveQuery, removeQuery }
})

if (typeof window !== 'undefined')
  registerStoresClient({ connectionsStore })
