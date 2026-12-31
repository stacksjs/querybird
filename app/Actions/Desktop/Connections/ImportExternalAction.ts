import type { ImportedConnectionCandidate, ImportedSshCandidate } from '../../../QueryBird/connection-import'
import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import SshProfile from '../../../Models/Desktop/SshProfile'
import { answer } from '../../../QueryBird/answer'
import { saveConnection } from '../../../QueryBird/connection-form'
import { discoverExternalConnections } from '../../../QueryBird/connection-import'
import { buildSshArgs } from '../../../QueryBird/ssh'

export default new Action({
  name: 'Import external connections',
  description: 'Discovers and imports connections from TablePlus, ~/.pgpass, ~/.my.cnf, and ~/.ssh/config without reading passwords.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const body = request.all() as {
        op?: 'scan' | 'import'
        connections?: ImportedConnectionCandidate[]
        sshProfiles?: ImportedSshCandidate[]
      }

      const existingConns = Connection.all()
      const existingNames = new Set(existingConns.map(c => String(c.name ?? '').toLowerCase()))
      const existingFiles = new Set(existingConns.map(c => String(c.file_path ?? '')).filter(Boolean))
      const existingSsh = new Set(SshProfile.all().map(p => String(p.name ?? '').toLowerCase()))

      if (body.op !== 'import') {
        const discovered = discoverExternalConnections()
        return {
          sources: discovered.sources,
          connections: discovered.connections.map(item => ({
            ...item,
            alreadyExists: existingNames.has(item.name.toLowerCase()) || Boolean(item.filePath && existingFiles.has(item.filePath)),
          })),
          sshProfiles: discovered.sshProfiles.map(item => ({
            ...item,
            alreadyExists: existingSsh.has(item.name.toLowerCase()),
          })),
        }
      }

      let importedConnections = 0
      let importedSshProfiles = 0
      let skipped = 0

      for (const item of body.connections ?? []) {
        if (!item?.name || !item?.engine) {
          skipped++
          continue
        }
        try {
          await saveConnection({
            name: item.name,
            engine: item.engine,
            host: item.host,
            port: item.port,
            username: item.username,
            database: item.database,
            filePath: item.filePath,
            environment: item.environment,
          })
          importedConnections++
        }
        catch {
          skipped++
        }
      }

      for (const ssh of body.sshProfiles ?? []) {
        if (!ssh?.name || !ssh?.host || !ssh?.user || existingSsh.has(ssh.name.toLowerCase())) {
          skipped++
          continue
        }
        try {
          const port = Number(ssh.port) || 22
          buildSshArgs({
            id: 'validate',
            host: ssh.host,
            port,
            user: ssh.user,
            auth: ssh.auth === 'key' ? 'key' : 'agent',
            identityFile: ssh.identityFile,
            jumpHost: ssh.jumpHost,
            remoteHost: '127.0.0.1',
            remotePort: 5432,
          }, 15432)
          SshProfile.create({
            name: ssh.name,
            host: ssh.host,
            port,
            user: ssh.user,
            auth: ssh.auth === 'key' ? 'key' : 'agent',
            identity_file: ssh.identityFile ?? null,
            jump_host: ssh.jumpHost ?? null,
          } as never)
          existingSsh.add(ssh.name.toLowerCase())
          importedSshProfiles++
        }
        catch {
          skipped++
        }
      }

      return { importedConnections, importedSshProfiles, skipped }
    })
  },
})
