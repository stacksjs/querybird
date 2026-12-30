import type { AiProvider } from '../../../QueryBird/ai/assistant'
import { Action } from '@stacksjs/actions'
import { AI_PROVIDERS } from '../../../Models/Desktop/AssistantThread'
import { aiKeySecretName } from '../../../QueryBird/ai/assistant'
import { answer } from '../../../QueryBird/answer'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Manage AI provider key',
  description: 'Stores or removes an AI provider API key in the OS keychain, never in SQLite.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const rawProvider = String(request.get('provider') ?? '')
      const provider: AiProvider | undefined = AI_PROVIDERS.find(p => p === rawProvider)
      if (!provider || (provider !== 'anthropic' && provider !== 'openai'))
        throw new EngineFailure({ message: 'Choose anthropic or openai.', code: 'INVALID_PROVIDER' })

      const key = request.get('apiKey')
      const secret = aiKeySecretName(provider)
      if (key === null || key === '') {
        await runtime.secrets.delete(secret)
        return { provider, configured: false }
      }
      await runtime.secrets.set(secret, String(key).trim())
      return { provider, configured: true }
    })
  },
})
