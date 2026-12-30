import type { AiProvider } from '../../../QueryBird/ai/assistant'
import { Action } from '@stacksjs/actions'
import AssistantMessage from '../../../Models/Desktop/AssistantMessage'
import AssistantThread, { AI_PROVIDERS } from '../../../Models/Desktop/AssistantThread'
import { aiKeySecretName, askAssistant } from '../../../QueryBird/ai/assistant'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { readProjectModels } from '../../../QueryBird/stacks/models'

export default new Action({
  name: 'Send assistant message',
  description: 'Asks the AI assistant using schema-only context by default and marks every write for approval.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const prompt = String(request.get('prompt') ?? '').trim()
      if (!prompt)
        throw new EngineFailure({ message: 'Type a question for the assistant.', code: 'INCOMPLETE' })

      const rawProvider = String(request.get('provider') ?? 'local')
      const provider: AiProvider = AI_PROVIDERS.find(p => p === rawProvider) ?? 'local'
      const modelName = typeof request.get('model') === 'string' && String(request.get('model')).trim()
        ? String(request.get('model')).trim()
        : undefined

      const threadUuid = typeof request.get('threadId') === 'string' ? String(request.get('threadId')).trim() : ''
      let thread = threadUuid ? AssistantThread.where('uuid', threadUuid).where('connection_id', connection.id).first() : undefined
      if (!thread) {
        thread = AssistantThread.create({
          connection_id: connection.id,
          title: prompt.slice(0, 80),
          provider,
          model: modelName ?? null,
        } as never)
      }

      const prior = AssistantMessage.where('assistant_thread_id', thread.id).orderBy('id', 'asc').get()
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .map(m => ({ role: m.role as 'user' | 'assistant', body: m.body }))

      await ensureOpen(connection)
      const catalog = await runtime.pool.request(id, BROWSE, 'catalog', {})
      const project = projectOf(connection)
      const models = project?.path ? readProjectModels(project.path) : []
      const apiKey = provider === 'anthropic' || provider === 'openai'
        ? await runtime.secrets.get(aiKeySecretName(provider))
        : null

      const reply = await askAssistant({
        prompt,
        history: prior,
        catalog,
        models,
        aiAccess: connection.ai_access,
        provider,
        model: modelName,
        apiKey,
        ollamaUrl: typeof request.get('ollamaUrl') === 'string' ? String(request.get('ollamaUrl')) : undefined,
      })

      const userMsg = AssistantMessage.create({
        assistant_thread_id: thread.id,
        role: 'user',
        body: prompt,
      } as never)

      const assistantMsg = AssistantMessage.create({
        assistant_thread_id: thread.id,
        role: 'assistant',
        body: reply.body,
        tool_calls: JSON.stringify(reply.proposals),
        input_tokens: reply.inputTokens ?? null,
        output_tokens: reply.outputTokens ?? null,
      } as never)

      return {
        thread: thread.toJSON(),
        userMessage: userMsg.toJSON(),
        assistantMessage: assistantMsg.toJSON(),
        reply,
      }
    })
  },
})
