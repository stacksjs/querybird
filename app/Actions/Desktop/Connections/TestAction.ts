import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { targetOfForm } from '../../../QueryBird/connection-form'
import { runtime } from '../../../QueryBird/runtime'

export interface TestStep {
  name: string
  ok: boolean
  detail: string
}

export default new Action({
  name: 'Test connection',
  description: 'Connects with what is in the form, without saving it, and reports each step separately.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const form = request.all() as Record<string, unknown>
      const tunnelId = `test:${crypto.randomUUID()}`
      const steps: TestStep[] = []
      const usesSsh = Boolean(Number(form.sshProfileId)) && form.engine !== 'sqlite'

      try {
        let target
        try {
          target = await targetOfForm(form, { tunnelId })
          if (usesSsh)
            steps.push({ name: 'SSH tunnel', ok: true, detail: `Forwarded through 127.0.0.1:${target.port}` })
        }
        catch (error) {
          if (usesSsh)
            steps.push({ name: 'SSH tunnel', ok: false, detail: (error as Error).message })
          throw error
        }

        const about = await runtime.pool.test(target)
        if (about.encrypted !== null) {
          steps.push({
            name: 'TLS',
            ok: true,
            detail: about.encrypted ? 'Encrypted connection' : 'Unencrypted (local or TLS off)',
          })
        }
        steps.push({ name: 'Sign-in & version', ok: true, detail: about.version })
        return { about, steps }
      }
      finally {
        runtime.ssh.close(tunnelId)
      }
    })
  },
})
