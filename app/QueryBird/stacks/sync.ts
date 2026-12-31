import { existsSync } from 'node:fs'
import Connection from '../../Models/Desktop/Connection'
import ConnectionGroup from '../../Models/Desktop/ConnectionGroup'
import StacksProject from '../../Models/Desktop/StacksProject'
import { startingAccessMode } from '../connection'
import { saveConnection } from '../connection-form'
import { invalidateProjectPathCache } from '../connections'
import { discoverStacksProjects, invalidateDiscoveryCache } from './discover'

const STACKS_GROUP_NAME = 'Stacks Apps'

export interface SyncStacksResult {
  scannedProjects: number
  syncedProjects: number
  createdConnections: number
  linkedConnections: number
  skippedConnections: number
  totalConnections: number
}

function ensureStacksGroup(): number {
  const existing = ConnectionGroup.where('name', STACKS_GROUP_NAME).first()
  if (existing)
    return existing.id
  const created = ConnectionGroup.create({
    uuid: crypto.randomUUID(),
    name: STACKS_GROUP_NAME,
    color: 'blue',
    position: 0,
  } as never)
  return created.id
}

/**
 * Scans the machine for Stacks projects and safely registers any missing
 * connections into QueryBird (deduplicated by file path or engine/host/port/db).
 * Passwords are stored strictly in the OS Keychain via `saveConnection`, never in SQLite,
 * and remote/production targets start in read-only mode.
 */
export async function syncDiscoveredStacksConnections(options: {
  homeDir?: string
  extraPaths?: string[]
  force?: boolean
} = {}): Promise<SyncStacksResult> {
  if (options.force)
    invalidateDiscoveryCache()

  const savedProjects = StacksProject.orderBy('name').get()
  const extraPaths = [...new Set([
    ...savedProjects.map(row => row.path).filter(Boolean),
    ...(options.extraPaths ?? []),
  ])]
  const discovered = discoverStacksProjects({ homeDir: options.homeDir, extraPaths })

  let syncedProjects = 0
  let createdConnections = 0
  let linkedConnections = 0
  let skippedConnections = 0

  const allConnections = Connection.orderBy('id').get()
  const savedByPath = new Map(savedProjects.map(row => [row.path, row]))
  const byFilePath = new Map<string, (typeof allConnections)[number]>()
  const byServerKey = new Map<string, (typeof allConnections)[number]>()

  const serverKeyOf = (engine: string, host?: string | null, port?: number | null, database?: string | null): string =>
    `${engine}|${(host || '127.0.0.1').toLowerCase()}|${port ?? ''}|${database ?? ''}`

  for (const conn of allConnections) {
    if (conn.file_path)
      byFilePath.set(conn.file_path, conn)
    else
      byServerKey.set(serverKeyOf(conn.engine, conn.host, conn.port, conn.database), conn)
  }

  let stacksGroupId: number | null = null
  const now = new Date().toISOString()

  for (const info of discovered) {
    const usable = info.connections.filter((c) => {
      if (c.engine === 'sqlite')
        return Boolean(c.filePath && existsSync(c.filePath))
      return true
    })
    if (!usable.length)
      continue

    syncedProjects++
    let project = savedByPath.get(info.path)
    if (project) {
      StacksProject.where('id', project.id).update({
        name: info.name,
        stacks_version: info.stacksVersion ?? null,
        capabilities: JSON.stringify(info.capabilities),
        last_seen_at: now,
      } as never)
    }
    else {
      project = StacksProject.create({
        path: info.path,
        name: info.name,
        registryId: info.registryId ?? null,
        stacksVersion: info.stacksVersion ?? null,
        capabilities: JSON.stringify(info.capabilities),
        lastSeenAt: now,
      } as never)
      savedByPath.set(info.path, project)
    }
    invalidateProjectPathCache(project.id)

    for (const item of usable) {
      const match = item.filePath
        ? byFilePath.get(item.filePath)
        : byServerKey.get(serverKeyOf(item.engine, item.host, item.port, item.database))

      if (match) {
        if (!match.stacks_project_id) {
          Connection.where('id', match.id).update({ stacks_project_id: project.id } as never)
          match.stacks_project_id = project.id
          linkedConnections++
        }
        else {
          skippedConnections++
        }
        continue
      }

      if (stacksGroupId === null)
        stacksGroupId = ensureStacksGroup()

      const env = item.environment ?? 'local'
      const label = item.isDefault || usable.length === 1
        ? info.name
        : `${info.name} (${item.name})`

      try {
        const created = await saveConnection({
          name: label,
          engine: item.engine,
          source: 'project',
          filePath: item.filePath,
          host: item.host,
          port: item.port,
          username: item.username,
          password: item.password,
          database: item.database,
          environment: env,
          accessMode: startingAccessMode(env),
          stacksProjectId: project.id,
          connectionGroupId: stacksGroupId,
        })
        createdConnections++
        const rowLike = created as unknown as (typeof allConnections)[number]
        if (item.filePath)
          byFilePath.set(item.filePath, rowLike)
        else
          byServerKey.set(serverKeyOf(item.engine, item.host, item.port, item.database), rowLike)
      }
      catch {
        skippedConnections++
      }
    }
  }

  return {
    scannedProjects: discovered.length,
    syncedProjects,
    createdConnections,
    linkedConnections,
    skippedConnections,
    totalConnections: Connection.count(),
  }
}
