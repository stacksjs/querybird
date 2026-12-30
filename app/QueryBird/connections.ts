import type { ConnectionTarget } from './engines/types'
import CatalogSnapshot from '../Models/Desktop/CatalogSnapshot'
import ChangeOperation from '../Models/Desktop/ChangeOperation'
import ChangeSet from '../Models/Desktop/ChangeSet'
import Connection from '../Models/Desktop/Connection'
import QueryRun from '../Models/Desktop/QueryRun'
import SavedQuery from '../Models/Desktop/SavedQuery'
import TableView from '../Models/Desktop/TableView'
import Transfer from '../Models/Desktop/Transfer'
import Workspace from '../Models/Desktop/Workspace'
import WorkspaceTab from '../Models/Desktop/WorkspaceTab'
import { EngineFailure } from './engines/errors'
import { runtime } from './runtime'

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

export async function targetOf(connection: ConnectionRow): Promise<ConnectionTarget> {
  return {
    engine: connection.engine,
    file: connection.file_path ?? undefined,
    host: connection.host ?? undefined,
    port: connection.port ?? undefined,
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
  if (connection.secret_ref)
    await runtime.secrets.delete(connection.secret_ref)
  const { id } = connection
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
