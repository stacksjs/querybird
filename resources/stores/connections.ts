import type { AccessMode, Engine, Environment } from '../../app/QueryBird/connection'
import { defineStore, registerStoresClient, state } from '@stacksjs/stx'
import { agent } from '../functions/agent-client'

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
  color?: string
  last_opened_at?: string
  open?: boolean
}
export interface SavedQueryInfo { uuid: string, title: string, body: string, engine?: string, favorite?: boolean }

export const connectionsStore = defineStore('qb-connections', () => {
  const list = state<ConnectionInfo[]>([])
  const queries = state<SavedQueryInfo[]>([])
  const loaded = state(false)

  async function load(): Promise<void> {
    const [{ connections }, library] = await Promise.all([
      agent.get<{ connections: ConnectionInfo[] }>('/connections'),
      agent.get<{ queries: SavedQueryInfo[] }>('/queries'),
    ])
    list.set(connections)
    queries.set(library.queries)
    loaded.set(true)
  }

  async function save(form: Record<string, unknown>, id?: string): Promise<ConnectionInfo> {
    const { connection } = id
      ? await agent.patch<{ connection: ConnectionInfo }>(`/connections/${id}`, form)
      : await agent.post<{ connection: ConnectionInfo }>('/connections', form)
    await load()
    return connection
  }

  async function remove(id: string): Promise<void> {
    await agent.delete(`/connections/${id}`)
    await load()
  }

  async function saveQuery(query: { id?: string, title: string, body: string, connection?: string, favorite?: boolean }): Promise<SavedQueryInfo> {
    const saved = await agent.post<{ query: SavedQueryInfo }>('/queries', query)
    await load()
    return saved.query
  }

  async function removeQuery(id: string): Promise<void> {
    await agent.delete(`/queries/${id}`)
    await load()
  }

  return { list, queries, loaded, load, save, remove, saveQuery, removeQuery }
})

if (typeof window !== 'undefined')
  registerStoresClient({ connectionsStore })
