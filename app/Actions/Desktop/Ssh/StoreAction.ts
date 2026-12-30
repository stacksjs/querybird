import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import SshProfile from '../../../Models/Desktop/SshProfile'
import { answer } from '../../../QueryBird/answer'
import { SSH_AUTH_MODES } from '../../../QueryBird/connection'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'
import { buildSshArgs } from '../../../QueryBird/ssh'

export default new Action({
  name: 'Save SSH profile',
  description: 'Creates or updates a reusable SSH tunnel profile.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const body = request.all() as Record<string, unknown>
      const name = String(body.name ?? '').trim()
      const host = String(body.host ?? '').trim()
      const user = String(body.user ?? '').trim()
      const port = Number(body.port ?? 22) || 22
      const auth = SSH_AUTH_MODES.find(a => a === body.auth) ?? 'agent'
      const identityFile = typeof body.identityFile === 'string' && body.identityFile.trim() ? body.identityFile.trim() : null
      const jumpHost = typeof body.jumpHost === 'string' && body.jumpHost.trim() ? body.jumpHost.trim() : null
      const hostKeyFingerprint = typeof body.hostKeyFingerprint === 'string' && body.hostKeyFingerprint.trim() ? body.hostKeyFingerprint.trim() : null

      if (!name || !host || !user)
        throw new EngineFailure({ message: 'Name, SSH host and SSH user are required.', code: 'INCOMPLETE' })

      // Validate arguments up front to reject option injection or invalid ports.
      buildSshArgs({
        id: 'validate',
        host,
        port,
        user,
        auth,
        identityFile: identityFile ?? undefined,
        jumpHost: jumpHost ?? undefined,
        hostKeyFingerprint: hostKeyFingerprint ?? undefined,
        remoteHost: '127.0.0.1',
        remotePort: 5432,
      }, 15432)

      const columns = {
        name,
        host,
        port,
        user,
        auth,
        identity_file: identityFile,
        jump_host: jumpHost,
        host_key_fingerprint: hostKeyFingerprint,
      }

      const uuid = typeof body.uuid === 'string' && body.uuid.trim() ? body.uuid.trim() : null
      let profile = uuid ? SshProfile.where('uuid', uuid).first() : undefined
      if (profile)
        SshProfile.where('id', profile.id).update(columns as never)
      else
        profile = SshProfile.create(columns as never)

      const secret = typeof body.secret === 'string' ? body.secret : undefined
      if (secret) {
        const ref = `ssh.${profile!.uuid}`
        await runtime.secrets.set(ref, secret)
        SshProfile.where('id', profile!.id).update({ secret_ref: ref } as never)
      }

      // Close active pools/tunnels for connections referencing this profile so updated SSH settings take effect.
      for (const conn of Connection.where('ssh_profile_id', profile!.id).get()) {
        if (conn.uuid) {
          runtime.pool.close(conn.uuid)
          runtime.ssh.close(conn.uuid)
        }
      }

      return { profile: SshProfile.find(profile!.id)!.toJSON() }
    }, 201)
  },
})
