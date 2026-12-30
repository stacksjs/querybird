import { Action } from '@stacksjs/actions'
import { aiKeySecretName } from '../../../QueryBird/ai/assistant'
import { answer } from '../../../QueryBird/answer'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Check configured AI keys',
  description: 'Reports which AI providers have an API key stored in the OS keychain without returning the secret.',
  method: 'GET',

  handle() {
    return answer(async () => {
      const [anthropic, openai] = await Promise.all([
        runtime.secrets.get(aiKeySecretName('anthropic')),
        runtime.secrets.get(aiKeySecretName('openai')),
      ])
      return {
        configured: {
          anthropic: Boolean(anthropic),
          openai: Boolean(openai),
        },
      }
    })
  },
})
