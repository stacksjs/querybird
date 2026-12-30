import type { ConnectionRow } from './connections'
import QueryRun from '../Models/Desktop/QueryRun'
import { EngineFailure } from './engines/errors'
import { isThisComputer } from './engines/server'
import { getLicenseStatus } from './licensing'

export interface WriteGuardInput {
  confirmed?: unknown
  confirmProduction?: unknown
}

/**
 * Centralized Section 9 safety guard for non-SQL writes (Redis, DynamoDB, Model updates, DDL/migrations).
 * Enforces read-only refusal, `confirm`-mode confirmation, and production connection-name confirmation.
 */
export function assertWriteAllowed(connection: ConnectionRow, input: WriteGuardInput, actionLabel: string): void {
  if (connection.access_mode === 'readonly')
    throw new EngineFailure({ message: `This connection is read-only, so ${actionLabel} is not allowed.`, code: 'READ_ONLY' })

  if (connection.environment === 'production' && input.confirmProduction !== connection.name) {
    throw new EngineFailure({
      message: `Type "${connection.name}" to confirm ${actionLabel} on production.`,
      code: 'CONFIRM_PRODUCTION',
    })
  }

  if (connection.access_mode === 'confirm' && input.confirmed !== true && input.confirmProduction !== connection.name) {
    throw new EngineFailure({
      message: `Confirm before ${actionLabel} on "${connection.name}".`,
      code: 'CONFIRM_REQUIRED',
    })
  }
}

/** Prevents running local `buddy migrate` / `buddy seed` when the active connection targets a remote/cloud server. */
export function assertLocalProjectConnection(connection: ConnectionRow, commandLabel: string): void {
  const sshId = (connection as unknown as { ssh_profile_id?: number | null }).ssh_profile_id
  if (connection.source === 'server' || sshId || (connection.host && !isThisComputer(connection.host))) {
    throw new EngineFailure({
      message: `${commandLabel} runs against the local project .env, not remote server "${connection.name}". Switch to the local project connection first.`,
      code: 'REMOTE_PROJECT_TARGET',
    })
  }
}

/** Records a non-SQL or model mutation in QueryRun history so every write path is auditable (Rule 6). */
export function recordActionRun(
  connection: ConnectionRow,
  source: 'editor' | 'grid' | 'import' | 'assistant' | 'mcp' | 'project',
  body: string,
  result: { ok: boolean, durationMs?: number, affectedRows?: number, errorMessage?: string, errorCode?: string },
): void {
  QueryRun.create({
    connection_id: connection.id,
    body: body.slice(0, 100_000),
    status: result.ok ? 'ok' : 'failed',
    source,
    durationMs: Math.round(result.durationMs ?? 0),
    ...(result.affectedRows !== undefined ? { affectedRows: result.affectedRows } : {}),
    ...(result.errorMessage ? { errorMessage: result.errorMessage.slice(0, 4000) } : {}),
    ...(result.errorCode ? { errorCode: result.errorCode.slice(0, 40) } : {}),
    startedAt: new Date().toISOString(),
  } as never)
}

/** True when a connection points to a remote host or uses SSH/cloud targeting (Pro feature). */
export function isRemoteConnection(connection: Pick<ConnectionRow, 'engine' | 'host' | 'source'> & { ssh_profile_id?: number | null }): boolean {
  if (connection.engine === 'sqlite')
    return false
  if (connection.ssh_profile_id || connection.source === 'server')
    return true
  if (connection.engine === 'turso' || connection.engine === 'dynamodb')
    return Boolean(connection.host && !isThisComputer(connection.host.replace(/^https?:\/\/|^libsql:\/\//i, '').split(/[/:]/)[0]))
  return Boolean(connection.host && !isThisComputer(connection.host))
}

/**
 * Server-side Pro license enforcement (Section 7).
 * Local databases remain 100% free with zero limits; Pro-only features check licensing in the agent.
 */
export async function assertProLicense(featureLabel: string): Promise<void> {
  if (process.env.QUERYBIRD_ENFORCE_PRO !== '1')
    return
  const status = await getLicenseStatus()
  if (!status.active) {
    throw new EngineFailure({
      message: `${featureLabel} requires QueryBird Pro. Local databases remain free forever.`,
      code: 'PRO_REQUIRED',
    })
  }
}
