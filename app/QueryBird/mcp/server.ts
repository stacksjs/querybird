import type { ResultColumn, RunEvent } from '../engines/types'
import { createHash, randomBytes } from 'node:crypto'
import ChangeSet from '../../Models/Desktop/ChangeSet'
import Connection from '../../Models/Desktop/Connection'
import McpToken from '../../Models/Desktop/McpToken'
import QueryRun from '../../Models/Desktop/QueryRun'
import { readCatalogNow, rememberedCatalog } from '../catalog'
import { ensureOpen, findConnection, projectOf } from '../connections'
import { EngineFailure } from '../engines/errors'
import { sanitizeSqlForHistory } from '../history'
import { runtime } from '../runtime'
import { reviewScript } from '../sql/policy'
import { maskRowCells, readProjectModels, SENSITIVE_COLUMN_NAMES } from '../stacks/models'

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const
const TOKEN_LAST_USED_TOUCH = new Map<number, number>()
const TOKEN_TOUCH_THROTTLE_MS = 60_000

const SELECT_PROJECTION_RE = /\bSELECT\b([\s\S]*?)\bFROM\b/i
const MASKED_COL_REGEX_CACHE = new Map<string, { aliasRe: RegExp, fnRe: RegExp }>()

function regexesForMaskedCol(col: string): { aliasRe: RegExp, fnRe: RegExp } {
  let entry = MASKED_COL_REGEX_CACHE.get(col)
  if (!entry) {
    const escaped = col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    entry = {
      aliasRe: new RegExp(`(?:^|[,\\s.(])["\`]?${escaped}["\`]?\\s+(?:AS\\s+)?["\`]?([a-z_]\\w*)["\`]?`, 'i'),
      fnRe: new RegExp(`\\b[a-z_][a-z0-9_]*\\s*\\([^)]*["\`]?${escaped}["\`]?`, 'i'),
    }
    MASKED_COL_REGEX_CACHE.set(col, entry)
  }
  return entry
}

export function hashMcpToken(plaintext: string): string {
  return createHash('sha256').update(plaintext).digest('hex')
}

export function generateMcpToken(): { plaintext: string, tokenHash: string } {
  const plaintext = `qb_mcp_${randomBytes(24).toString('hex')}`
  return { plaintext, tokenHash: hashMcpToken(plaintext) }
}

const byHash = (hash: string) => McpToken.where('token_hash', hash).first()
export type McpTokenRow = NonNullable<ReturnType<typeof byHash>>

export function authenticateMcpBearer(authHeader: string | null | undefined): McpTokenRow {
  const match = /^Bearer\s+(.+)$/i.exec((authHeader ?? '').trim())
  if (!match?.[1])
    throw new EngineFailure({ message: 'Missing Authorization: Bearer <token> header.', code: 'UNAUTHORIZED' })
  const token = byHash(hashMcpToken(match[1].trim()))
  if (!token || token.revoked_at)
    throw new EngineFailure({ message: 'Invalid or revoked MCP token.', code: 'UNAUTHORIZED' })
  const now = Date.now()
  const lastTouch = TOKEN_LAST_USED_TOUCH.get(token.id) ?? 0
  if (now - lastTouch >= TOKEN_TOUCH_THROTTLE_MS) {
    TOKEN_LAST_USED_TOUCH.set(token.id, now)
    McpToken.where('id', token.id).update({ last_used_at: new Date(now).toISOString() } as never)
  }
  return token
}

function allowedConnectionIds(token: McpTokenRow): Set<string> | null {
  if (!token.connection_ids)
    return null
  try {
    const parsed = typeof token.connection_ids === 'string' ? JSON.parse(token.connection_ids) : token.connection_ids
    if (Array.isArray(parsed) && parsed.length > 0)
      return new Set(parsed.map(String))
  }
  catch { /* allow all mcp-enabled connections */ }
  return null
}

function assertConnectionAllowed(token: McpTokenRow, uuid: string, requireWrite: boolean) {
  const conn = findConnection(uuid)
  const scoped = allowedConnectionIds(token)
  if (scoped && !scoped.has(conn.uuid!))
    throw new EngineFailure({ message: 'This MCP token is not scoped to that connection.', code: 'FORBIDDEN' })
  if (conn.mcp_access === 'off')
    throw new EngineFailure({ message: 'MCP access is turned off for this connection.', code: 'MCP_DISABLED' })
  if (requireWrite) {
    if (token.permission !== 'write')
      throw new EngineFailure({ message: 'This MCP token only has read permission.', code: 'FORBIDDEN' })
    if (conn.mcp_access !== 'write')
      throw new EngineFailure({ message: 'This connection only allows read-only MCP access.', code: 'FORBIDDEN' })
    if (conn.access_mode === 'readonly')
      throw new EngineFailure({ message: 'This connection is read-only.', code: 'READ_ONLY' })
  }
  return conn
}

/**
 * Prevents Rule 10 alias bypasses such as `SELECT payment_token AS x FROM orders`
 * where output column name masking alone would fail to recognize the hidden source column.
 */
export function detectsMaskedColumnAlias(sql: string, maskedColumns: Set<string>): string | null {
  if (!maskedColumns.size)
    return null
  const selectMatch = SELECT_PROJECTION_RE.exec(sql)
  if (!selectMatch)
    return null
  const projection = selectMatch[1]!.trim()
  if (projection === '*')
    return null
  const lowerProjection = projection.toLowerCase()
  for (const col of maskedColumns) {
    const lowerCol = col.toLowerCase()
    if (!lowerProjection.includes(lowerCol))
      continue
    const { aliasRe, fnRe } = regexesForMaskedCol(lowerCol)
    const m = aliasRe.exec(projection)
    if (m?.[1] && m[1].toLowerCase() !== lowerCol)
      return col
    // Also catch expressions wrapping masked columns (e.g. SUBSTR(payment_token, 1, 10))
    if (fnRe.test(projection))
      return col
  }
  return null
}

export const MCP_TOOLS = [
  {
    name: 'list_connections',
    description: 'List QueryBird database connections enabled for MCP access.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'describe_schema',
    description: 'Return tables, columns, indexes, foreign keys, and Stacks model relations for a connection.',
    inputSchema: { type: 'object', properties: { connectionId: { type: 'string' } }, required: ['connectionId'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'run_read_query',
    description: 'Execute a read-only SQL query with sensitive columns masked.',
    inputSchema: {
      type: 'object',
      properties: { connectionId: { type: 'string' }, sql: { type: 'string' }, limit: { type: 'number' } },
      required: ['connectionId', 'sql'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'run_write_query',
    description: 'Stage a write SQL statement for explicit human review and approval in QueryBird (never auto-executes).',
    inputSchema: {
      type: 'object',
      properties: { connectionId: { type: 'string' }, sql: { type: 'string' } },
      required: ['connectionId', 'sql'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
] as const

export interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

/** Handles an MCP JSON-RPC 2.0 request. Returns `null` for notifications (caller sends HTTP 202 empty). */
export async function handleMcpRpc(token: McpTokenRow, rpc: JsonRpcRequest): Promise<Record<string, unknown> | null> {
  const isNotification = rpc.id === undefined || rpc.method.startsWith('notifications/')
  const id = rpc.id ?? null

  if (rpc.method === 'notifications/initialized' || rpc.method.startsWith('notifications/'))
    return null

  if (rpc.method === 'ping')
    return { jsonrpc: '2.0', id, result: {} }

  if (rpc.method === 'initialize') {
    const requested = typeof rpc.params?.protocolVersion === 'string' ? rpc.params.protocolVersion : ''
    const negotiated = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
      ? requested
      : SUPPORTED_PROTOCOL_VERSIONS[0]
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: negotiated,
        serverInfo: { name: 'querybird', version: '0.1.0' },
        capabilities: { tools: {}, resources: {} },
      },
    }
  }

  if (rpc.method === 'resources/list') {
    const scoped = allowedConnectionIds(token)
    const resources = Connection.orderBy('position').get()
      .filter(c => c.mcp_access !== 'off' && (!scoped || scoped.has(c.uuid!)))
      .map(c => ({
        uri: `querybird://connections/${c.uuid}/schema`,
        name: `${c.name} schema`,
        description: `Tables, columns, relations and masked columns for ${c.name} (${c.engine})`,
        mimeType: 'application/json',
      }))
    return { jsonrpc: '2.0', id, result: { resources } }
  }

  if (rpc.method === 'resources/read') {
    const uri = String(rpc.params?.uri ?? '')
    const match = /^querybird:\/\/connections\/([^/]+)\/schema$/i.exec(uri)
    if (!match?.[1]) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unsupported resource URI "${uri}".` },
      }
    }
    try {
      const schema = await describeSchemaPayload(token, match[1])
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(schema, null, 2),
          }],
        },
      }
    }
    catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: (error as Error).message },
      }
    }
  }

  if (rpc.method === 'tools/list')
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } }

  if (rpc.method === 'tools/call') {
    const params = rpc.params ?? {}
    const name = String(params.name ?? '')
    const args = (params.arguments && typeof params.arguments === 'object') ? params.arguments as Record<string, unknown> : {}
    try {
      const payload = await executeMcpTool(token, name, args)
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: false },
      }
    }
    catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ error: (error as Error).message }) }],
          isError: true,
        },
      }
    }
  }

  if (isNotification)
    return null

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unknown MCP method "${rpc.method}".` },
  }
}

async function describeSchemaPayload(token: McpTokenRow, connectionId: string) {
  const conn = assertConnectionAllowed(token, connectionId, false)
  const catalog = rememberedCatalog(conn) ?? await readCatalogNow(conn)
  const project = projectOf(conn)
  const models = project?.path ? readProjectModels(project.path) : []
  return {
    dialect: catalog.dialect,
    tables: catalog.tables.map(t => ({
      schema: t.schema,
      name: t.name,
      columns: t.columns.map(c => ({ name: c.name, type: c.type, nullable: c.nullable, primaryKey: c.primaryKey })),
      indexes: t.indexes,
      foreignKeys: t.foreignKeys,
    })),
    models: models.map(m => ({ name: m.name, table: m.table, maskedColumns: m.maskedColumns, relationships: m.relationships, states: m.states })),
  }
}

async function executeMcpTool(token: McpTokenRow, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'list_connections') {
    const scoped = allowedConnectionIds(token)
    const connections = Connection.orderBy('position').get()
      .filter(c => c.mcp_access !== 'off' && (!scoped || scoped.has(c.uuid!)))
      .map(c => ({
        id: c.uuid,
        name: c.name,
        engine: c.engine,
        environment: c.environment,
        accessMode: c.access_mode,
        mcpAccess: c.mcp_access,
      }))
    return { connections }
  }

  const connectionId = String(args.connectionId ?? '')
  if (!connectionId)
    throw new EngineFailure({ message: 'connectionId is required.', code: 'INCOMPLETE' })

  if (name === 'describe_schema')
    return describeSchemaPayload(token, connectionId)

  if (name === 'run_read_query' || name === 'run_write_query') {
    const isWrite = name === 'run_write_query'
    const conn = assertConnectionAllowed(token, connectionId, isWrite)
    const sql = String(args.sql ?? '').trim()
    if (!sql)
      throw new EngineFailure({ message: 'sql is required.', code: 'INCOMPLETE' })
    await ensureOpen(conn)
    const dialect = runtime.pool.about(connectionId)!.dialect

    if (!isWrite) {
      const check = reviewScript(sql, dialect, 'readonly')
      if (check.verdict === 'refuse')
        throw new EngineFailure({ message: check.reason || 'Only read-only queries are allowed in run_read_query.', code: 'READ_ONLY' })
    }
    else {
      // Section 9 Rules 6 & 7: always run SQL safety policy, flag WHERE-less writes, and stage for human click approval (never self-approve).
      const check = reviewScript(sql, dialect, 'confirm')
      if (check.verdict === 'refuse')
        throw new EngineFailure({ message: check.reason || 'Write statement refused by safety policy.', code: 'READ_ONLY' })
      const everyRowWarning = check.writes?.some(w => w.everyRow)
        ? 'Warning: this statement modifies every row (no WHERE clause).'
        : undefined
      const staged = ChangeSet.create({
        connection_id: conn.id,
        status: 'draft',
        sql: sanitizeSqlForHistory(sql),
      } as never)
      return {
        requiresApproval: true,
        stagedChangeSetId: staged.uuid,
        sql,
        ...(everyRowWarning ? { warning: everyRowWarning } : {}),
        message: 'Staged for human approval in QueryBird. MCP agents cannot self-approve write queries (Rule 6).',
      }
    }

    // Gather all masked columns across the project once so sensitive columns are never leaked over MCP (Rule 10).
    const allMasked = new Set<string>(SENSITIVE_COLUMN_NAMES)
    const project = projectOf(conn)
    if (project?.path) {
      for (const m of readProjectModels(project.path)) {
        for (const col of m.maskedColumns)
          allMasked.add(col.toLowerCase())
      }
    }

    const aliasedSecret = detectsMaskedColumnAlias(sql, allMasked)
    if (aliasedSecret) {
      throw new EngineFailure({
        message: `Column "${aliasedSecret}" is marked sensitive/hidden and cannot be aliased or transformed in MCP queries (Rule 10).`,
        code: 'MASKED_COLUMN_BLOCKED',
      })
    }

    const startedAt = new Date().toISOString()
    const limit = Math.min(Math.max(1, Number(args.limit) || 100), 500)
    const mcpLane = `mcp:${token.uuid ?? token.id}`
    let columns: ResultColumn[] = []
    const rows: unknown[][] = []
    let affected: number | null = null
    let ms = 0
    let errorMsg: string | undefined

    await runtime.pool.run(connectionId, { lane: mcpLane, sql, limit }, (event: RunEvent) => {
      if (event.t === 'columns')
        columns = event.columns
      else if (event.t === 'rows') {
        const masked = allMasked.size ? maskRowCells(columns, event.rows, allMasked).rows : event.rows
        rows.push(...masked)
      }
      else if (event.t === 'done') {
        affected = event.affected
        ms = event.ms
      }
      else if (event.t === 'error') {
        errorMsg = event.message
        ms = event.ms
      }
    })

    QueryRun.create({
      connection_id: conn.id,
      mcp_token_id: token.id,
      body: sanitizeSqlForHistory(sql),
      status: errorMsg ? 'failed' : 'ok',
      source: 'mcp',
      durationMs: Math.round(ms),
      rowCount: rows.length,
      ...(affected !== null ? { affectedRows: affected } : {}),
      ...(errorMsg ? { errorMessage: errorMsg } : {}),
      startedAt,
    } as never)

    if (errorMsg)
      throw new EngineFailure({ message: errorMsg, code: 'QUERY_ERROR' })

    return { columns: columns.map(c => c.name), rows, affected, ms }
  }

  throw new EngineFailure({ message: `Unknown tool "${name}".`, code: 'UNKNOWN_TOOL' })
}
