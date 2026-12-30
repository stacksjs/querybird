import type { ConnectionTarget } from './engines/types'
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
import { readProjectModels, SENSITIVE_COLUMN_NAMES } from './stacks/models'

const byUuid = (uuid: string) => Connection.where('uuid', uuid).first()
/** A saved connection with its model's methods. */
export type ConnectionRow = NonNullable<ReturnType<typeof byUuid>>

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

export function maskedColumnsForTable(connection: ConnectionRow, tableName: string): Set<string> {
  const masked = new Set<string>(SENSITIVE_COLUMN_NAMES)
  const project = projectOf(connection)
  if (!project?.path)
    return masked
  const models = readProjectModels(project.path)
  const model = models.find(m => m.table.toLowerCase() === tableName.toLowerCase())
  if (model) {
    for (const col of model.maskedColumns)
      masked.add(col.toLowerCase())
  }
  return masked
}

/** Collects every hidden/sensitive/encrypted column across models referenced in a SQL query plus well-known credential columns. */
export function maskedColumnsForSql(connection: ConnectionRow, sql: string): Set<string> {
  const masked = new Set<string>(SENSITIVE_COLUMN_NAMES)
  const project = projectOf(connection)
  if (!project?.path)
    return masked
  const models = readProjectModels(project.path)
  const lowerSql = sql.toLowerCase()
  for (const model of models) {
    if (!model.maskedColumns.length)
      continue
    if (lowerSql.includes(model.table.toLowerCase())) {
      for (const col of model.maskedColumns)
        masked.add(col.toLowerCase())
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
  if (sshProfileId && connection.engine !== 'sqlite') {
    const profile = SshProfile.find(sshProfileId)
    if (profile) {
      const secret = profile.secret_ref ? (await runtime.secrets.get(profile.secret_ref)) ?? undefined : undefined
      const tunnel = await runtime.ssh.open({
        id: options?.tunnelId ?? connection.uuid ?? `ephemeral:${crypto.randomUUID()}`,
        host: profile.host,
        port: Number(profile.port ?? 22),
        user: profile.user,
        auth: profile.auth,
        identityFile: profile.identity_file ?? undefined,
        jumpHost: profile.jump_host ?? undefined,
        hostKeyFingerprint: profile.host_key_fingerprint ?? undefined,
        secret,
        remoteHost: originalHost || '127.0.0.1',
        remotePort: Number(port || defaultPortOf(connection.engine)),
      })
      remoteHost = originalHost || '127.0.0.1'
      host = tunnel.localHost
      port = tunnel.localPort
    }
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
    ...(connection.secret_ref ? { password: await runtime.secrets.get(connection.secret_ref) ?? undefined } : {}),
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
  for (const thread of AssistantThread.where('connection_id', id).get())
    AssistantMessage.where('assistant_thread_id', thread.id).delete()
  AssistantThread.where('connection_id', id).delete()
  for (const changeSet of ChangeSet.where('connection_id', id).get())
    ChangeOperation.where('change_set_id', changeSet.id).delete()
  ChangeSet.where('connection_id', id).delete()
  Transfer.where('connection_id', id).delete()
  for (const workspace of Workspace.where('connection_id', id).get())
    WorkspaceTab.where('workspace_id', workspace.id).delete()
  Workspace.where('connection_id', id).delete()
  CatalogSnapshot.where('connection_id', id).delete()
  TableView.where('connection_id', id).delete()
  QueryRun.where('connection_id', id).delete()
  SavedQuery.where('connection_id', id).update({ connection_id: null } as never)
  Connection.where('id', id).delete()
}
