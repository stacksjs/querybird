import type { CloudTargetInfo } from '../../../QueryBird/stacks/project-ops'
import { resolve } from 'node:path'
import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import SshProfile from '../../../Models/Desktop/SshProfile'
import StacksProject from '../../../Models/Desktop/StacksProject'
import { answer } from '../../../QueryBird/answer'
import { startingAccessMode } from '../../../QueryBird/connection'
import { saveConnection } from '../../../QueryBird/connection-form'
import { invalidateProjectPathCache } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { inspectStacksProject, invalidateDiscoveryCache } from '../../../QueryBird/stacks/discover'
import { readProjectModels } from '../../../QueryBird/stacks/models'

export default new Action({
  name: 'Open Stacks project',
  description: 'Links a local Stacks project or deployed server and creates or reuses its connection.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const rawPath = String(request.get('path') ?? '').trim()
      if (!rawPath)
        throw new EngineFailure({ message: 'Provide a Stacks project folder path.', code: 'INCOMPLETE' })

      const absPath = resolve(rawPath)
      const info = inspectStacksProject(absPath)
      if (!info)
        throw new EngineFailure({ message: `"${absPath}" does not look like a Stacks project.`, code: 'NOT_STACKS_PROJECT' })

      const now = new Date().toISOString()
      let project = StacksProject.where('path', absPath).first()
      if (project) {
        StacksProject.where('id', project.id).update({
          name: info.name,
          stacks_version: info.stacksVersion ?? null,
          capabilities: JSON.stringify(info.capabilities),
          last_seen_at: now,
        } as never)
        project = StacksProject.find(project.id)!
      }
      else {
        project = StacksProject.create({
          path: absPath,
          name: info.name,
          registryId: info.registryId ?? null,
          stacksVersion: info.stacksVersion ?? null,
          capabilities: JSON.stringify(info.capabilities),
          lastSeenAt: now,
        } as never)
      }
      invalidateDiscoveryCache()
      invalidateProjectPathCache(project.id)

      const cloudTarget = request.get('cloudTarget') as CloudTargetInfo | undefined
      if (cloudTarget?.host) {
        const env = cloudTarget.environment ?? 'production'
        let sshProfile = SshProfile.where('host', cloudTarget.host).where('user', cloudTarget.user || 'deploy').first()
        if (!sshProfile) {
          sshProfile = SshProfile.create({
            name: `${info.name} (${cloudTarget.name})`,
            host: cloudTarget.host,
            port: Number(cloudTarget.port ?? 22) || 22,
            user: cloudTarget.user || 'deploy',
            auth: 'agent',
          } as never)
        }
        const engine = cloudTarget.engine || 'postgres'
        const connName = `${info.name} - ${cloudTarget.name}`
        const existing = Connection.where('stacks_project_id', project.id).where('name', connName).first()
        const connection = existing
          ? existing.toJSON()
          : await saveConnection({
              name: connName,
              engine,
              source: 'server',
              host: '127.0.0.1',
              port: engine === 'postgres' ? 5432 : 3306,
              database: cloudTarget.database || info.name,
              environment: env,
              accessMode: startingAccessMode(env),
              sshProfileId: sshProfile.id,
              stacksProjectId: project.id,
            })
        return { project: project.toJSON(), connection, models: readProjectModels(absPath) }
      }

      const requestedConn = String(request.get('connectionName') ?? '').trim()
      const chosen = info.connections.find(c => c.name === requestedConn)
        ?? info.connections.find(c => c.isDefault)
        ?? info.connections[0]

      if (!chosen)
        throw new EngineFailure({ message: `No database connection was found in "${info.name}".`, code: 'NO_DATABASE' })

      const connLabel = chosen.isDefault ? info.name : `${info.name} (${chosen.name})`
      const candidates = Connection.where('stacks_project_id', project.id).where('source', 'project').get()
      const existing = candidates.find(c =>
        c.name === connLabel
        || (chosen.filePath && c.file_path === chosen.filePath)
        || (!chosen.filePath && c.engine === chosen.engine && c.database === (chosen.database ?? null) && c.host === (chosen.host ?? null)),
      )
      const connection = existing
        ? existing.toJSON()
        : await saveConnection({
            name: connLabel,
            engine: chosen.engine,
            source: 'project',
            filePath: chosen.filePath,
            host: chosen.host,
            port: chosen.port,
            username: chosen.username,
            password: chosen.password,
            database: chosen.database,
            environment: 'local',
            accessMode: 'confirm',
            stacksProjectId: project.id,
          })

      return { project: project.toJSON(), connection, models: readProjectModels(absPath) }
    })
  },
})
