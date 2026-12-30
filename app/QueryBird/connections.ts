import type { ConnectionTarget } from './engines/types'
import { transaction } from '@stacksjs/orm'
import AssistantMessage from '../Models/Desktop/AssistantMessage'
import AssistantThread from '../Models/Desktop/AssistantThread'
import CatalogSnapshot from '../Models/Desktop/CatalogSnapshot'
import ChangeOperation from '../Models/Desktop/ChangeOperation'
import ChangeSet from '../Models/Desktop/ChangeSet'
import Connection from '../Models/Desktop/Connection'
import QueryRun from '../Models/Desktop/QueryRun'
import SavedQuery from '../Models/Desktop/SavedQuery'
import SshProfile from '../Models/Desktop/SshProfile'
import StacksProject from '../Models/Desktop/StacksProject'
import TableView from '../Models/Desktop/TableView'
import Transfer from '../Models/Desktop/Transfer'
import Workspace from '../Models/Desktop/Workspace'
import WorkspaceTab from '../Models/Desktop/WorkspaceTab'
import { clearCatalogCache } from './catalog'
import { EngineFailure } from './engines/errors'
import { defaultPortOf } from './engines/server'
import { runtime } from './runtime'
import { getProjectMaskedByTable, SENSITIVE_COLUMN_NAMES } from './stacks/models'

const byUuid = (uuid: string) => Connection.where('uuid', uuid).first()
/** A saved connection with its model's methods. */
export type ConnectionRow = NonNullable<ReturnType<typeof byUuid>>

const PROJECT_PATH_CACHE = new Map<number, { path: string | null, at: number }>()
const PROJECT_PATH_TTL_MS = 30_000

export function invalidateProjectPathCache(projectId?: number): void {
  if (projectId !== undefined)
    PROJECT_PATH_CACHE.delete(projectId)
  else
    PROJECT_PATH_CACHE.clear()
}

export function findConnection(uuid: string): ConnectionRow {
  const connection = byUuid(uuid)
  if (!connection)
    throw new EngineFailure({ message: 'This connection no longer exists.', code: 'NOT_FOUND' })
  return connection
}

export const secretName = (uuid: string): string => `connection.${uuid}`

export function projectOf(connection: ConnectionRow): ReturnType<typeof StacksProject.find> | null {
  const projectId = (connection as unknown as { stacks_project_id?: number | null }).stacks_project_id
  if (!projectId)
    return null
  return StacksProject.find(projectId) ?? null
}

function projectPathOf(connection: ConnectionRow): string | null {
  const projectId = (connection as unknown as { stacks_project_id?: number | null }).stacks_project_id
  if (!projectId)
    return null
  const now = Date.now()
  const cached = PROJECT_PATH_CACHE.get(projectId)
  if (cached && (now - cached.at) < PROJECT_PATH_TTL_MS)
    return cached.path
  const project = StacksProject.find(projectId)
  const path = project?.path ?? null
  PROJECT_PATH_CACHE.set(projectId, { path, at: now })
  return path
}

export function maskedColumnsForTable(connection: ConnectionRow, tableName: string): Set<string> {
  const masked = new Set<string>(SENSITIVE_COLUMN_NAMES)
  const projectPath = projectPathOf(connection)
  if (!projectPath)
    return masked
  const cols = getProjectMaskedByTable(projectPath).get(tableName.toLowerCase())
  if (cols) {
    for (const col of cols)
      masked.add(col)
  }
  return masked
}

/** Collects every hidden/sensitive/encrypted column across models referenced in a SQL query plus well-known credential columns. */
export function maskedColumnsForSql(connection: ConnectionRow, sql: string): Set<string> {
  const masked = new Set<string>(SENSITIVE_COLUMN_NAMES)
  const projectPath = projectPathOf(connection)
  if (!projectPath)
    return masked
  const maskedByTable = getProjectMaskedByTable(projectPath)
  if (!maskedByTable.size)
    return masked
  const lowerSql = sql.toLowerCase()
  for (const [tableLower, cols] of maskedByTable) {
    if (lowerSql.includes(tableLower)) {
      for (const col of cols)
        masked.add(col)
    }
  }
  return masked
}

export async function targetOf(connection: ConnectionRow, options?: { tunnelId?: string }): Promise<ConnectionTarget> {
  const originalHost = connection.host ?? undefined
  let host = originalHost
  let port = connection.port ?? undefined
  let remoteHost: string | undefined

  const sshProfileId = (connection as unknown as { ssh_profile_id?: number | null }).ssh_profile_id
  const profile = (sshProfileId && connection.engine !== 'sqlite') ? SshProfile.find(sshProfileId) : null

  // Fetch SSH and DB keychain secrets in parallel to avoid two serial keychain round-trips.
  const [sshSecret, dbPassword] = await Promise.all([
    profile?.secret_ref ? runtime.secrets.get(profile.secret_ref) : Promise.resolve(null),
    connection.secret_ref ? runtime.secrets.get(connection.secret_ref) : Promise.resolve(null),
  ])

  if (profile) {
    const tunnel = await runtime.ssh.open({
      id: options?.tunnelId ?? connection.uuid ?? `ephemeral:${crypto.randomUUID()}`,
      host: profile.host,
      port: Number(profile.port ?? 22),
      user: profile.user,
      auth: profile.auth,
      identityFile: profile.identity_file ?? undefined,
      jumpHost: profile.jump_host ?? undefined,
      hostKeyFingerprint: profile.host_key_fingerprint ?? undefined,
      secret: sshSecret ?? undefined,
      remoteHost: originalHost || '127.0.0.1',
      remotePort: Number(port || defaultPortOf(connection.engine)),
    })
    remoteHost = originalHost || '127.0.0.1'
    host = tunnel.localHost
    port = tunnel.localPort
  }

  return {
    engine: connection.engine,
    file: connection.file_path ?? undefined,
    host,
    ...(remoteHost ? { remoteHost } : {}),
    port,
    username: connection.username ?? undefined,
    database: connection.database ?? undefined,
    tls: connection.tls_mode,
    readonly: connection.access_mode === 'readonly',
    ...(dbPassword ? { password: dbPassword } : {}),
  }
}

/** Opens a connection unless it is open already. */
export async function ensureOpen(connection: ConnectionRow): Promise<void> {
  if (!runtime.pool.about(connection.uuid!))
    await runtime.pool.open(connection.uuid!, await targetOf(connection))
}

/** Removes a connection with everything that belongs to it, its password included. Saved queries stay, without it. */
export async function deleteConnection(connection: ConnectionRow): Promise<void> {
  runtime.pool.close(connection.uuid!)
  runtime.ssh.close(connection.uuid!)
  clearCatalogCache(connection.id)
  if (connection.secret_ref)
    await runtime.secrets.delete(connection.secret_ref)
  const { id } = connection
  transaction(() => {
    const threadIds = AssistantThread.where('connection_id', id).select('id').get().map(t => t.id)
    if (threadIds.length)
      AssistantMessage.whereIn('assistant_thread_id', threadIds).delete()
    AssistantThread.where('connection_id', id).delete()

    const changeSetIds = ChangeSet.where('connection_id', id).select('id').get().map(cs => cs.id)
    if (changeSetIds.length)
      ChangeOperation.whereIn('change_set_id', changeSetIds).delete()
    ChangeSet.where('connection_id', id).delete()

    Transfer.where('connection_id', id).delete()

    const workspaceIds = Workspace.where('connection_id', id).select('id').get().map(w => w.id)
    if (workspaceIds.length)
      WorkspaceTab.whereIn('workspace_id', workspaceIds).delete()
    Workspace.where('connection_id', id).delete()

    CatalogSnapshot.where('connection_id', id).delete()
    TableView.where('connection_id', id).delete()
    QueryRun.where('connection_id', id).delete()
    SavedQuery.where('connection_id', id).update({ connection_id: null } as never)
    Connection.where('id', id).delete()
  })
}
