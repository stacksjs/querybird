import type { ResultColumn, RunEvent } from '../engines/types'
import { createHash, randomBytes } from 'node:crypto'
import Connection from '../../Models/Desktop/Connection'
import McpToken from '../../Models/Desktop/McpToken'
import QueryRun from '../../Models/Desktop/QueryRun'
import { ensureOpen, findConnection, maskedColumnsForTable, projectOf } from '../connections'
import { EngineFailure } from '../engines/errors'
import { BROWSE } from '../engines/protocol'
import { runtime } from '../runtime'
import { reviewScript } from '../sql/policy'
import { maskRowCells, readProjectModels } from '../stacks/models'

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
  McpToken.where('id', token.id).update({ last_used_at: new Date().toISOString() } as never)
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

export const MCP_TOOLS = [
  {
    name: 'list_connections',
    description: 'List QueryBird database connections enabled for MCP access.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'describe_schema',
    description: 'Return tables, columns, indexes, foreign keys, and Stacks model relations for a connection.',
    inputSchema: { type: 'object', properties: { connectionId: { type: 'string' } }, required: ['connectionId'] },
  },
  {
    name: 'run_read_query',
    description: 'Execute a read-only SQL query with sensitive columns masked.',
    inputSchema: {
      type: 'object',
      properties: { connectionId: { type: 'string' }, sql: { type: 'string' }, limit: { type: 'number' } },
      required: ['connectionId', 'sql'],
    },
  },
  {
    name: 'run_write_query',
    description: 'Propose or execute a write SQL statement (requires write token, write MCP access, and explicit approval).',
    inputSchema: {
      type: 'object',
      properties: { connectionId: { type: 'string' }, sql: { type: 'string' }, approved: { type: 'boolean' } },
      required: ['connectionId', 'sql'],
    },
  },
] as const

export interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export async function handleMcpRpc(token: McpTokenRow, rpc: JsonRpcRequest): Promise<Record<string, unknown>> {
  const id = rpc.id ?? null
  if (rpc.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'querybird', version: '0.1.0' },
        capabilities: { tools: {} },
      },
    }
  }
  if (rpc.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } }
  }
  if (rpc.method === 'tools/call') {
    const params = rpc.params ?? {}
    const name = String(params.name ?? '')
    const args = (params.arguments && typeof params.arguments === 'object') ? params.arguments as Record<string, unknown> : {}
    try {
      const payload = await executeMcpTool(token, name, args)
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] },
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
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unknown MCP method "${rpc.method}".` },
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

  if (name === 'describe_schema') {
    const conn = assertConnectionAllowed(token, connectionId, false)
    await ensureOpen(conn)
    const catalog = await runtime.pool.request(connectionId, BROWSE, 'catalog', {})
    const project = projectOf(conn)
    const models = project?.path ? readProjectModels(project.path) : []
    return {
      dialect: catalog.dialect,
      tables: catalog.tables.map(t => ({
        schema: t.schema,
        name: t.name,
        columns: t.columns.map(c => ({ name: c.name, type: c.type, primaryKey: c.primaryKey })),
        foreignKeys: t.foreignKeys,
      })),
      models: models.map(m => ({ name: m.name, table: m.table, maskedColumns: m.maskedColumns, relationships: m.relationships })),
    }
  }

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
    else if (!args.approved) {
      return { requiresApproval: true, sql, message: 'Set approved: true after explicit user confirmation to run this write statement.' }
    }

    const startedAt = new Date().toISOString()
    const run = QueryRun.create({
      connection_id: conn.id,
      mcp_token_id: token.id,
      body: sql,
      status: 'running',
      source: 'mcp',
      started_at: startedAt,
    } as never)

    // Gather all masked columns across the project so sensitive columns are never leaked over MCP (Rule 10)
    const allMasked = new Set<string>()
    const project = projectOf(conn)
    if (project?.path) {
      for (const m of readProjectModels(project.path)) {
        for (const col of m.maskedColumns)
          allMasked.add(col.toLowerCase())
      }
    }
    const tableHint = /\bFROM\s+[`"]?(\w+)[`"]?/i.exec(sql)?.[1]
    if (tableHint) {
      for (const col of maskedColumnsForTable(conn, tableHint))
        allMasked.add(col)
    }

    const limit = Math.min(Math.max(1, Number(args.limit) || 100), 500)
    let columns: ResultColumn[] = []
    const rows: unknown[][] = []
    let affected: number | null = null
    let ms = 0
    let errorMsg: string | undefined

    await runtime.pool.run(connectionId, { lane: BROWSE, sql, limit }, (event: RunEvent) => {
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

    QueryRun.where('id', run.id).update({
      status: errorMsg ? 'failed' : 'ok',
      duration_ms: Math.round(ms),
      row_count: rows.length,
      affected_rows: affected,
      ...(errorMsg ? { error_message: errorMsg } : {}),
    } as never)

    if (errorMsg)
      throw new EngineFailure({ message: errorMsg, code: 'QUERY_ERROR' })

    return { columns: columns.map(c => c.name), rows, affected, ms }
  }

  throw new EngineFailure({ message: `Unknown tool "${name}".`, code: 'UNKNOWN_TOOL' })
}
