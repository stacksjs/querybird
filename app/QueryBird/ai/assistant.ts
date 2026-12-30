import type { Catalog, SupportedDialect } from '../engines/types'
import type { ProjectModelMeta } from '../stacks/models'
import { EngineFailure } from '../engines/errors'
import { normalizeOllamaUrl } from '../preferences'
import { reviewScript } from '../sql/policy'

export type AiProvider = 'anthropic' | 'openai' | 'ollama' | 'local'

export interface AssistantSqlProposal {
  sql: string
  isWrite: boolean
  requiresApproval: boolean
  warning?: string
}

export interface AssistantReply {
  body: string
  proposals: AssistantSqlProposal[]
  visibility: 'schema' | 'rows'
  provider: AiProvider
  model: string
  inputTokens?: number
  outputTokens?: number
}

export interface SampleTableRows {
  table: string
  columns: string[]
  rows: Array<Array<string | null>>
}

export const aiKeySecretName = (provider: AiProvider): string => `ai.key.${provider}`

/**
 * Rule 9 & Rule 10 (Section 9): default is schema only (zero row data leaves the machine).
 * Masked columns are explicitly tagged and never sampled even when `aiAccess === 'rows'`.
 */
export function buildSchemaContext(
  catalog: Catalog | null,
  models: ProjectModelMeta[],
  aiAccess: 'off' | 'schema' | 'rows',
  sampleRows?: SampleTableRows[],
): string {
  if (aiAccess === 'off')
    throw new EngineFailure({ message: 'AI access is turned off for this connection. Enable Schema or Rows access in connection settings.', code: 'AI_DISABLED' })

  const modelByTable = new Map(models.map(m => [m.table.toLowerCase(), m]))
  const lines: string[] = [
    `Dialect: ${catalog?.dialect ?? 'sqlite'}`,
    `Visibility: ${aiAccess === 'rows' ? 'Structure and non-sensitive sample rows' : 'Structure only (no row data)'}`,
    '',
    'Tables:',
  ]

  for (const table of (catalog?.tables ?? []).slice(0, 80)) {
    const model = modelByTable.get(table.name.toLowerCase())
    const maskedSet = new Set((model?.maskedColumns ?? []).map(c => c.toLowerCase()))
    const attrByCol = new Map((model?.attributes ?? []).map(a => [a.column.toLowerCase(), a]))
    const cols = table.columns.map((col) => {
      const attr = attrByCol.get(col.name.toLowerCase())
      const flags = [
        col.primaryKey ? 'PK' : '',
        !col.nullable ? 'NOT NULL' : '',
        maskedSet.has(col.name.toLowerCase()) ? 'MASKED' : '',
        attr?.enumValues?.length ? `enum(${attr.enumValues.join('|')})` : '',
      ].filter(Boolean).join(',')
      return `${col.name}:${col.type}${flags ? `[${flags}]` : ''}`
    }).join(', ')
    lines.push(`- ${table.name} (${cols})`)
    if (table.foreignKeys.length) {
      lines.push(`  fks: ${table.foreignKeys.map(fk => `${fk.columns.join('+')}->${fk.table}(${fk.references.join('+')})`).join(', ')}`)
    }
    if (table.indexes.length) {
      lines.push(`  indexes: ${table.indexes.map(i => `${i.unique ? 'UNIQUE ' : ''}(${i.columns.join(',')})`).join(', ')}`)
    }
    if (model?.relationships.length) {
      lines.push(`  relations: ${model.relationships.map(r => `${r.kind} ${r.target}`).join(', ')}`)
    }
    if (model?.states && Object.keys(model.states).length) {
      for (const [col, sm] of Object.entries(model.states))
        lines.push(`  states.${col}: ${Object.entries(sm.transitions).map(([from, to]) => `${from}->[${to.join(',')}]`).join('; ')}`)
    }
  }

  if (aiAccess === 'rows' && sampleRows?.length) {
    lines.push('', 'Sample rows (masked columns excluded):')
    for (const sample of sampleRows) {
      lines.push(`Table ${sample.table} (${sample.columns.join(', ')}):`)
      for (const row of sample.rows.slice(0, 5))
        lines.push(`  ${JSON.stringify(row)}`)
    }
  }

  return lines.join('\n')
}

/** Extract fenced SQL blocks from an assistant response and classify every write for explicit approval (Rule 6). */
export function extractSqlProposals(markdown: string, dialect: SupportedDialect): AssistantSqlProposal[] {
  const proposals: AssistantSqlProposal[] = []
  const re = /```(?:sql|sqlite|postgres|postgresql|mysql)?\s*\n([\s\S]*?)```/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(markdown)) !== null) {
    const sql = match[1]!.trim()
    if (!sql)
      continue
    const review = reviewScript(sql, dialect, 'confirm')
    const isWrite = review.verdict !== 'run'
    proposals.push({
      sql,
      isWrite,
      requiresApproval: isWrite,
      ...(review.writes?.some(w => w.everyRow) ? { warning: 'Modifies every row (no WHERE clause).' } : {}),
    })
  }
  return proposals
}

/** Offline schema-aware assistant fallback when no external AI key is configured. */
function localDraftReply(prompt: string, catalog: Catalog | null, dialect: SupportedDialect): string {
  const lower = prompt.toLowerCase()
  const tables = catalog?.tables ?? []
  const mentioned = tables.find(t => lower.includes(t.name.toLowerCase())) ?? tables[0]
  if (!mentioned)
    return 'No tables are loaded in this catalog yet. Open a connection or refresh the catalog first.'

  const quote = (n: string) => (dialect === 'mysql' || dialect === 'singlestore' || dialect === 'vitess') ? `\`${n}\`` : `"${n}"`
  if (/\bcount\b|\bhow many\b/.test(lower)) {
    return `Here is a count query for ${mentioned.name}:\n\n\`\`\`sql\nSELECT COUNT(*) AS total\nFROM ${quote(mentioned.name)};\n\`\`\``
  }
  if (/\bschema\b|\bcolumns?\b|\bdescribe\b/.test(lower)) {
    const colList = mentioned.columns.map(c => `- \`${c.name}\` (${c.type}${c.primaryKey ? ', PK' : ''})`).join('\n')
    return `Columns on **${mentioned.name}**:\n${colList}`
  }
  const orderCol = mentioned.columns.find(c => c.primaryKey)?.name ?? mentioned.columns[0]?.name
  const orderClause = orderCol ? `\nORDER BY ${quote(orderCol)} DESC` : ''
  return `Here is a query for **${mentioned.name}** based on your current schema:\n\n\`\`\`sql\nSELECT *\nFROM ${quote(mentioned.name)}${orderClause}\nLIMIT 50;\n\`\`\`\n\nConfigure an Anthropic, OpenAI, or local Ollama key in Settings to use a live model.`
}

export async function askAssistant(args: {
  prompt: string
  history: Array<{ role: 'user' | 'assistant', body: string }>
  catalog: Catalog | null
  models: ProjectModelMeta[]
  aiAccess: 'off' | 'schema' | 'rows'
  provider: AiProvider
  model?: string
  apiKey?: string | null
  ollamaUrl?: string
  sampleRows?: SampleTableRows[]
}): Promise<AssistantReply> {
  const schemaContext = buildSchemaContext(args.catalog, args.models, args.aiAccess, args.sampleRows)
  const dialect = args.catalog?.dialect ?? 'sqlite'
  const visibility = args.aiAccess === 'rows' ? 'rows' : 'schema'
  const systemPrompt = [
    'You are QueryBird Assistant, a concise SQL and Stacks database helper.',
    'Always wrap runnable SQL in ```sql fences.',
    'Never invent tables or columns that are not in the schema below.',
    'Never ask for or display values from columns marked [MASKED].',
    '',
    schemaContext,
  ].join('\n')

  if (args.provider === 'local' || (args.provider !== 'ollama' && !args.apiKey)) {
    const body = localDraftReply(args.prompt, args.catalog, dialect)
    return {
      body,
      proposals: extractSqlProposals(body, dialect),
      visibility,
      provider: 'local',
      model: 'schema-assistant',
    }
  }

  if (args.provider === 'anthropic') {
    const model = args.model || 'claude-sonnet-4-20250514'
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'content-type': 'application/json',
        'x-api-key': args.apiKey!,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        system: systemPrompt,
        messages: [
          ...args.history.slice(-8).map(m => ({ role: m.role, content: m.body })),
          { role: 'user', content: args.prompt },
        ],
      }),
    })
    if (!res.ok)
      throw new EngineFailure({ message: `Anthropic API error (${res.status}): ${(await res.text()).slice(0, 200)}`, code: 'AI_PROVIDER_ERROR' })
    const data = await res.json() as { content?: Array<{ text?: string }>, usage?: { input_tokens?: number, output_tokens?: number } }
    const body = (data.content ?? []).map(c => c.text ?? '').join('\n').trim()
    return {
      body,
      proposals: extractSqlProposals(body, dialect),
      visibility,
      provider: 'anthropic',
      model,
      inputTokens: data.usage?.input_tokens,
      outputTokens: data.usage?.output_tokens,
    }
  }

  if (args.provider === 'openai') {
    const model = args.model || 'gpt-4o-mini'
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${args.apiKey!}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...args.history.slice(-8).map(m => ({ role: m.role, content: m.body })),
          { role: 'user', content: args.prompt },
        ],
      }),
    })
    if (!res.ok)
      throw new EngineFailure({ message: `OpenAI API error (${res.status}): ${(await res.text()).slice(0, 200)}`, code: 'AI_PROVIDER_ERROR' })
    const data = await res.json() as { choices?: Array<{ message?: { content?: string } }>, usage?: { prompt_tokens?: number, completion_tokens?: number } }
    const body = data.choices?.[0]?.message?.content?.trim() ?? ''
    return {
      body,
      proposals: extractSqlProposals(body, dialect),
      visibility,
      provider: 'openai',
      model,
      inputTokens: data.usage?.prompt_tokens,
      outputTokens: data.usage?.completion_tokens,
    }
  }

  // Ollama local server (strictly loopback-validated to prevent SSRF)
  const baseUrl = normalizeOllamaUrl(args.ollamaUrl)
  const model = args.model || 'llama3.2'
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        ...args.history.slice(-8).map(m => ({ role: m.role, content: m.body })),
        { role: 'user', content: args.prompt },
      ],
    }),
  })
  if (!res.ok)
    throw new EngineFailure({ message: `Ollama error (${res.status}): ${(await res.text()).slice(0, 200)}`, code: 'AI_PROVIDER_ERROR' })
  const data = await res.json() as { message?: { content?: string } }
  const body = data.message?.content?.trim() ?? ''
  return {
    body,
    proposals: extractSqlProposals(body, dialect),
    visibility,
    provider: 'ollama',
    model,
  }
}
