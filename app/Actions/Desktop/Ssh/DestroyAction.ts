import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import SshProfile from '../../../Models/Desktop/SshProfile'
import { answer } from '../../../QueryBird/answer'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Delete SSH profile',
  description: 'Deletes an SSH profile, clears references and removes its secret.',
  method: 'DELETE',

  handle(request) {
    return answer(async () => {
      const uuid = request.getParam('id')
      const profile = SshProfile.where('uuid', uuid).first()
      if (!profile)
        throw new EngineFailure({ message: 'SSH profile no longer exists.', code: 'NOT_FOUND' })
      if (profile.secret_ref)
        await runtime.secrets.delete(profile.secret_ref)
      for (const conn of Connection.where('ssh_profile_id', profile.id).get()) {
        if (conn.uuid) {
          runtime.pool.close(conn.uuid)
          runtime.ssh.close(conn.uuid)
        }
      }
      Connection.where('ssh_profile_id', profile.id).update({ ssh_profile_id: null } as never)
      SshProfile.where('id', profile.id).delete()
      return { ok: true }
    })
  },
})
