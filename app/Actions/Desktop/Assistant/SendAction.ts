import type { AiProvider, SampleTableRows } from '../../../QueryBird/ai/assistant'
import type { RunEvent } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import AssistantMessage from '../../../Models/Desktop/AssistantMessage'
import AssistantThread, { AI_PROVIDERS } from '../../../Models/Desktop/AssistantThread'
import { aiKeySecretName, askAssistant } from '../../../QueryBird/ai/assistant'
import { answer } from '../../../QueryBird/answer'
import { readCatalogNow, rememberedCatalog } from '../../../QueryBird/catalog'
import { ensureOpen, findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { normalizeOllamaUrl, readPreferences } from '../../../QueryBird/preferences'
import { runtime } from '../../../QueryBird/runtime'
import { quoteName, quoteTable } from '../../../QueryBird/sql/select'
import { readProjectModels, SENSITIVE_COLUMN_NAMES } from '../../../QueryBird/stacks/models'

export default new Action({
  name: 'Send assistant message',
  description: 'Asks the AI assistant using schema-only context by default, or non-masked sample rows when opted in.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const prompt = String(request.get('prompt') ?? '').trim()
      if (!prompt)
        throw new EngineFailure({ message: 'Type a question for the assistant.', code: 'INCOMPLETE' })

      const prefs = await readPreferences()
      const rawProvider = String(request.get('provider') ?? prefs.aiProvider ?? 'local')
      const provider: AiProvider = AI_PROVIDERS.find(p => p === rawProvider) ?? 'local'
      const modelName = (typeof request.get('model') === 'string' && String(request.get('model')).trim())
        ? String(request.get('model')).trim()
        : (prefs.aiModel || undefined)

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

      const prior = AssistantMessage.where('assistant_thread_id', thread.id).orderBy('id', 'desc').limit(10).get()
        .reverse()
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .slice(-8)
        .map(m => ({ role: m.role as 'user' | 'assistant', body: m.body }))

      const [, apiKey] = await Promise.all([
        ensureOpen(connection),
        provider === 'anthropic' || provider === 'openai'
          ? runtime.secrets.get(aiKeySecretName(provider))
          : Promise.resolve(null),
      ])
      const about = runtime.pool.about(id)!
      const catalog = rememberedCatalog(connection) ?? await readCatalogNow(connection)
      const project = projectOf(connection)
      const models = project?.path ? readProjectModels(project.path) : []

      // When the user explicitly opted into `ai_access === 'rows'`, sample up to 5 rows from up to 3 relevant tables,
      // strictly omitting every Rule 10 masked column so secrets never leave the machine.
      const sampleRows: SampleTableRows[] = []
      if (connection.ai_access === 'rows' && !about.nonSql && catalog.tables.length) {
        const lowerPrompt = prompt.toLowerCase()
        const mentioned = catalog.tables.filter(t => lowerPrompt.includes(t.name.toLowerCase()))
        const targetTables = (mentioned.length ? mentioned : catalog.tables).slice(0, 3)
        const maskedByTable = new Map<string, readonly string[]>()
        for (const m of models) {
          if (m.maskedColumns.length)
            maskedByTable.set(m.table.toLowerCase(), m.maskedColumns.map(c => c.toLowerCase()))
        }
        for (const tbl of targetTables) {
          const masked = new Set<string>(SENSITIVE_COLUMN_NAMES)
          for (const col of maskedByTable.get(tbl.name.toLowerCase()) ?? [])
            masked.add(col)
          const safeCols = tbl.columns.filter(c => !masked.has(c.name.toLowerCase())).slice(0, 12)
          if (!safeCols.length)
            continue
          const colList = safeCols.map(c => quoteName(c.name, about.dialect)).join(', ')
          const sql = `SELECT ${colList} FROM ${quoteTable({ schema: tbl.schema ?? null, name: tbl.name }, about.dialect)} LIMIT 5`
          const rows: Array<Array<string | null>> = []
          try {
            await runtime.pool.run(id, { lane: BROWSE, sql, limit: 5 }, (ev: RunEvent) => {
              if (ev.t === 'rows') {
                for (const r of ev.rows) {
                  rows.push(r.map(cell => cell === null ? null : (typeof cell === 'string' ? cell.slice(0, 120) : ('text' in cell ? cell.text.slice(0, 120) : `[${cell.bytes}B]`))))
                }
              }
            })
            if (rows.length)
              sampleRows.push({ table: tbl.name, columns: safeCols.map(c => c.name), rows })
          }
          catch { /* best-effort sampling */ }
        }
      }

      const reply = await askAssistant({
        prompt,
        history: prior,
        catalog,
        models,
        aiAccess: connection.ai_access,
        provider,
        model: modelName,
        apiKey,
        ollamaUrl: normalizeOllamaUrl(request.get('ollamaUrl') ?? prefs.ollamaUrl),
        sampleRows,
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
        toolCalls: JSON.stringify(reply.proposals),
        inputTokens: reply.inputTokens ?? null,
        outputTokens: reply.outputTokens ?? null,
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
