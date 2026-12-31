import type { ConnectionRow } from './connections'
import type { ConnectionTarget } from './engines/types'
import Connection from '../Models/Desktop/Connection'
import { ACCESS_MODES, AI_ACCESS, BADGE_COLORS, CONNECTION_SOURCES, ENGINES, environmentOf, MCP_ACCESS, startingAccessMode, TLS_MODES } from './connection'
import { findConnection, secretName, targetOf } from './connections'
import { runtime } from './runtime'

/** What the form sends. The password is only here on its way to the keychain. */
interface ConnectionForm extends Record<string, unknown> { id?: string, password?: string }

const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

/** The form as columns, keeping only the fields its engine uses. */
export function columnsOf(form: ConnectionForm) {
  const file = form.engine === 'sqlite'
  const environment = environmentOf(form.environment)
  const sshProfileId = form.sshProfileId !== undefined ? (Number(form.sshProfileId) || null) : undefined
  const stacksProjectId = form.stacksProjectId !== undefined ? (Number(form.stacksProjectId) || null) : undefined
  const connectionGroupId = form.connectionGroupId !== undefined ? (Number(form.connectionGroupId) || null) : undefined
  const source = form.source !== undefined ? (CONNECTION_SOURCES.find(s => s === form.source) ?? 'manual') : undefined
  const aiAccess = form.aiAccess !== undefined ? (AI_ACCESS.find(a => a === form.aiAccess) ?? 'schema') : undefined
  const mcpAccess = form.mcpAccess !== undefined ? (MCP_ACCESS.find(m => m === form.mcpAccess) ?? 'off') : undefined
  return {
    name: text(form.name) ?? '',
    engine: ENGINES.find(engine => engine === form.engine) ?? String(form.engine) as never,
    ...(source !== undefined ? { source } : {}),
    file_path: file ? text(form.filePath) : null,
    host: file ? null : text(form.host),
    port: file ? null : Number(form.port) || null,
    username: file ? null : text(form.username),
    database: file ? null : text(form.database),
    tls_mode: TLS_MODES.find(mode => mode === form.tlsMode) ?? 'prefer',
    environment,
    access_mode: ACCESS_MODES.find(mode => mode === form.accessMode) ?? startingAccessMode(environment),
    ...(aiAccess !== undefined ? { ai_access: aiAccess } : {}),
    ...(mcpAccess !== undefined ? { mcp_access: mcpAccess } : {}),
    color: BADGE_COLORS.find(color => color === form.color) ?? null,
    ...(sshProfileId !== undefined ? { ssh_profile_id: file ? null : sshProfileId } : {}),
    ...(stacksProjectId !== undefined ? { stacks_project_id: stacksProjectId } : {}),
    ...(connectionGroupId !== undefined ? { connection_group_id: connectionGroupId } : {}),
  }
}

export async function saveConnection(form: ConnectionForm, existing?: ConnectionRow): Promise<object> {
  const columns = columnsOf(form)
  if (existing)
    existing.update(columns as never)
  const connection = existing ?? Connection.create({ ...columns, position: Connection.count() } as never) as unknown as ConnectionRow
  const uuid = connection.uuid!

  // An empty field is a password that was not typed. `null` is one that was removed.
  if (form.password || form.password === null) {
    const name = secretName(uuid)
    if (form.password)
      await runtime.secrets.set(name, form.password)
    else
      await runtime.secrets.delete(name)
    Connection.where('id', connection.id).update({ secret_ref: form.password ? name : null } as never)
  }
  // What is open was opened with the old settings (including any SSH tunnel).
  if (existing) {
    runtime.pool.close(uuid)
    runtime.ssh.close(uuid)
  }
  return findConnection(uuid).toJSON()
}

/** What to connect to for a test: the form, with the saved password when none was typed, without leaking SSH tunnels. */
export async function targetOfForm(form: ConnectionForm, options?: { tunnelId?: string }): Promise<ConnectionTarget> {
  const columns = columnsOf(form)
  let savedPassword: string | undefined
  if (form.id && !form.password) {
    const existing = findConnection(form.id)
    if (existing.secret_ref)
      savedPassword = (await runtime.secrets.get(existing.secret_ref)) ?? undefined
  }
  const typed = await targetOf({ ...columns, secret_ref: null } as unknown as ConnectionRow, { tunnelId: options?.tunnelId })
  return { ...typed, password: form.password || savedPassword }
}
