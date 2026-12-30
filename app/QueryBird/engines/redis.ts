import type { Catalog, ConnectionTarget, EngineConnection, ResultSet, Session, Value } from './types'
import { RedisClient } from 'bun'
import { EngineFailure } from './errors'

export interface RedisKeyEntry {
  key: string
  type: string
  ttl: number
}

export interface RedisKeyDetail {
  key: string
  type: string
  ttl: number
  value: unknown
  memoryBytes?: number | null
  totalLength?: number | null
}

export interface RedisApi {
  scan: (pattern: string, cursor: string, count: number) => Promise<{ cursor: string, keys: RedisKeyEntry[] }>
  getKey: (key: string) => Promise<RedisKeyDetail>
  setKey: (args: { key: string, type: string, value: unknown, ttl?: number | null }) => Promise<{ ok: true }>
  deleteKey: (key: string) => Promise<{ deleted: number }>
}

const REDIS_READ_COMMANDS = new Set([
  'GET', 'MGET', 'STRLEN', 'GETRANGE', 'EXISTS', 'TYPE', 'TTL', 'PTTL', 'EXPIRETIME',
  'HGET', 'HGETALL', 'HKEYS', 'HVALS', 'HLEN', 'HEXISTS', 'HMGET', 'HSCAN',
  'LRANGE', 'LLEN', 'LINDEX',
  'SMEMBERS', 'SCARD', 'SISMEMBER', 'SSCAN',
  'ZRANGE', 'ZREVRANGE', 'ZCARD', 'ZSCORE', 'ZRANK', 'ZSCAN',
  'SCAN', 'DBSIZE', 'INFO', 'PING', 'TIME',
  'XLEN', 'XRANGE', 'XREVRANGE', 'XINFO',
  'JSON.GET', 'JSON.TYPE', 'JSON.OBJLEN', 'JSON.ARRLEN',
])

/** Subcommands that are strictly read-only for multi-action Redis commands. */
const REDIS_READ_SUBCOMMANDS: Record<string, Set<string>> = {
  CONFIG: new Set(['GET']),
  CLIENT: new Set(['LIST', 'ID', 'INFO', 'GETNAME']),
  MEMORY: new Set(['USAGE', 'STATS', 'DOCTOR', 'MALLOC-STATS']),
  SLOWLOG: new Set(['GET', 'LEN']),
  OBJECT: new Set(['ENCODING', 'REFCOUNT', 'IDLETIME', 'FREQ']),
}

/** True when a parsed Redis command is strictly read-only (never mutates state or server config). */
export function isRedisReadCommand(tokens: string[]): boolean {
  const cmd = (tokens[0] ?? '').toUpperCase()
  if (!cmd)
    return false
  if (REDIS_READ_COMMANDS.has(cmd))
    return true
  const allowedSubs = REDIS_READ_SUBCOMMANDS[cmd]
  if (!allowedSubs)
    return false
  const sub = (tokens[1] ?? '').toUpperCase()
  return allowedSubs.has(sub)
}

/** Parse a Redis CLI command line into tokens, supporting single and double quotes. */
export function parseRedisCommand(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: string | null = null
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (quote) {
      if (ch === '\\' && i + 1 < input.length) {
        current += input[++i]!
        continue
      }
      if (ch === quote) {
        quote = null
        continue
      }
      current += ch
      continue
    }
    if (ch === '"' || ch === '\'') {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current)
    tokens.push(current)
  return tokens
}

/** Rule 8 (Section 8): never run KEYS; enforce strict read-only command + subcommand allowlist when readonly. */
export function assertRedisCommandAllowed(tokens: string[], readonly: boolean): void {
  const cmd = (tokens[0] ?? '').toUpperCase()
  if (!cmd)
    throw new EngineFailure({ message: 'Enter a Redis command.', code: 'EMPTY' })
  if (cmd === 'KEYS')
    throw new EngineFailure({ message: 'QueryBird refuses KEYS because it blocks Redis servers. Use SCAN instead.', code: 'FORBIDDEN_KEYS' })
  if (readonly && !isRedisReadCommand(tokens)) {
    const label = tokens[1] && REDIS_READ_SUBCOMMANDS[cmd] ? `${cmd} ${tokens[1].toUpperCase()}` : cmd
    throw new EngineFailure({ message: `This Redis connection is read-only, so ${label} is not allowed.`, code: 'READ_ONLY' })
  }
}

export function redisUrlOf(target: ConnectionTarget): string {
  const scheme = target.tls === 'require' || target.tls === 'verify' ? 'rediss' : 'redis'
  const host = target.host || '127.0.0.1'
  const port = target.port || 6379
  const auth = target.password
    ? `${target.username ? `${encodeURIComponent(target.username)}:` : ':'}${encodeURIComponent(target.password)}@`
    : ''
  const db = target.database && /^\d+$/.test(target.database) ? `/${target.database}` : ''
  return `${scheme}://${auth}${host}:${port}${db}`
}

function formatRedisResult(raw: unknown): ResultSet {
  if (raw === null || raw === undefined)
    return { columns: [{ name: 'value', type: 'null', kind: 'text' }], rows: [[null]], affected: null }
  if (Array.isArray(raw)) {
    const rows: Value[][] = raw.map((item, index) => [
      String(index + 1),
      item === null || item === undefined ? null : (typeof item === 'object' ? JSON.stringify(item) : String(item)),
    ])
    return {
      columns: [
        { name: '#', type: 'integer', kind: 'number' },
        { name: 'value', type: 'text', kind: 'text' },
      ],
      rows,
      affected: null,
    }
  }
  if (typeof raw === 'object') {
    const rows: Value[][] = Object.entries(raw as Record<string, unknown>).map(([k, v]) => [
      k,
      v === null || v === undefined ? null : (typeof v === 'object' ? JSON.stringify(v) : String(v)),
    ])
    return {
      columns: [
        { name: 'field', type: 'text', kind: 'text' },
        { name: 'value', type: 'text', kind: 'text' },
      ],
      rows,
      affected: null,
    }
  }
  return {
    columns: [{ name: 'result', type: typeof raw === 'number' ? 'integer' : 'text', kind: typeof raw === 'number' ? 'number' : 'text' }],
    rows: [[String(raw)]],
    affected: null,
  }
}

/** Opens a Redis / Valkey server using Bun's native RedisClient. Never runs KEYS. */
export async function openRedis(target: ConnectionTarget): Promise<EngineConnection> {
  const url = redisUrlOf(target)
  let client: RedisClient
  let version = 'Redis'
  try {
    client = new RedisClient(url, {
      connectionTimeout: 10_000,
      ...(target.tls === 'verify' || target.tls === 'require' ? { tls: { rejectUnauthorized: target.tls === 'verify' } } : {}),
    })
    await client.connect()
    const info = String(await client.send('INFO', ['server']) ?? '')
    const match = /redis_version:([^\r\n]+)/.exec(info)
    if (match?.[1])
      version = `Redis ${match[1].trim()}`
  }
  catch (error) {
    try { client!?.close() }
    catch { /* ignore */ }
    throw new EngineFailure({
      message: `Could not reach Redis at ${target.host || '127.0.0.1'}:${target.port || 6379}: ${(error as Error).message}`,
      code: 'UNREACHABLE',
    })
  }

  const redis: RedisApi = {
    async scan(pattern = '*', cursor = '0', count = 100) {
      const safeCount = Math.min(Math.max(10, Number(count) || 100), 500)
      const res = await client.send('SCAN', [cursor || '0', 'MATCH', pattern || '*', 'COUNT', String(safeCount)]) as [string, string[]]
      const nextCursor = String(res?.[0] ?? '0')
      const names = Array.isArray(res?.[1]) ? res[1].map(String) : []
      const keys: RedisKeyEntry[] = new Array(names.length)
      const BATCH_SIZE = 50
      for (let i = 0; i < names.length; i += BATCH_SIZE) {
        const slice = names.slice(i, i + BATCH_SIZE)
        const resolved = await Promise.all(slice.map(async (key) => {
          const [type, ttl] = await Promise.all([
            client.send('TYPE', [key]).then(String).catch(() => 'unknown'),
            client.send('TTL', [key]).then(v => Number(v)).catch(() => -1),
          ])
          return { key, type, ttl }
        }))
        for (let j = 0; j < resolved.length; j++)
          keys[i + j] = resolved[j]!
      }
      return { cursor: nextCursor, keys }
    },
    async getKey(key: string): Promise<RedisKeyDetail> {
      const [type, ttl, memoryBytes] = await Promise.all([
        client.send('TYPE', [key]).then(String),
        client.send('TTL', [key]).then(v => Number(v)),
        client.send('MEMORY', ['USAGE', key]).then(v => v === null ? null : Number(v)).catch(() => null),
      ])
      let value: unknown = null
      let totalLength: number | null = null
      if (type === 'string') {
        value = await client.send('GET', [key])
      }
      else if (type === 'hash') {
        value = await client.send('HGETALL', [key])
        totalLength = value && typeof value === 'object' ? Object.keys(value as Record<string, unknown>).length : null
      }
      else if (type === 'list') {
        const [items, len] = await Promise.all([
          client.send('LRANGE', [key, '0', '199']),
          client.send('LLEN', [key]).then(v => Number(v)).catch(() => null),
        ])
        value = items
        totalLength = len
      }
      else if (type === 'set') {
        value = await client.send('SMEMBERS', [key])
        totalLength = Array.isArray(value) ? value.length : null
      }
      else if (type === 'zset') {
        const [items, len] = await Promise.all([
          client.send('ZRANGE', [key, '0', '199', 'WITHSCORES']),
          client.send('ZCARD', [key]).then(v => Number(v)).catch(() => null),
        ])
        value = items
        totalLength = len
      }
      else if (type === 'stream') {
        const [items, len] = await Promise.all([
          client.send('XRANGE', [key, '-', '+', 'COUNT', '200']).catch(() => []),
          client.send('XLEN', [key]).then(v => Number(v)).catch(() => null),
        ])
        value = items
        totalLength = len
      }
      return { key, type, ttl, value, memoryBytes, totalLength }
    },
    async setKey({ key, type, value, ttl }) {
      if (target.readonly)
        throw new EngineFailure({ message: 'This Redis connection is read-only, so keys cannot be modified.', code: 'READ_ONLY' })
      if (!key)
        throw new EngineFailure({ message: 'Key name is required.', code: 'INCOMPLETE' })

      // Preserve existing TTL when caller omitted `ttl` instead of silently dropping expiration.
      let effectiveTtl = ttl
      if (effectiveTtl === undefined) {
        const currentTtl = await client.send('TTL', [key]).then(v => Number(v)).catch(() => -1)
        if (currentTtl > 0)
          effectiveTtl = currentTtl
      }

      const applyExpire = async () => {
        if (effectiveTtl !== undefined && effectiveTtl !== null) {
          const secs = Math.floor(Number(effectiveTtl))
          if (secs > 0)
            await client.send('EXPIRE', [key, String(secs)])
          else if (secs === -1)
            await client.send('PERSIST', [key])
        }
      }

      if (type === 'string') {
        if (effectiveTtl !== undefined && effectiveTtl !== null && Math.floor(Number(effectiveTtl)) > 0)
          await client.send('SET', [key, String(value ?? ''), 'EX', String(Math.floor(Number(effectiveTtl)))])
        else
          await client.send('SET', [key, String(value ?? '')])
        if (effectiveTtl === -1)
          await client.send('PERSIST', [key])
        return { ok: true }
      }

      // Wrap DEL + rewrite + EXPIRE in MULTI/EXEC so a mid-write error cannot delete the key.
      const commands: Array<[string, string[]]> = []
      if (type === 'hash' && value && typeof value === 'object' && !Array.isArray(value)) {
        const pairs: string[] = []
        for (const [k, v] of Object.entries(value as Record<string, unknown>))
          pairs.push(k, String(v ?? ''))
        commands.push(['DEL', [key]])
        if (pairs.length)
          commands.push(['HSET', [key, ...pairs]])
      }
      else if (type === 'list' && Array.isArray(value)) {
        commands.push(['DEL', [key]])
        if (value.length)
          commands.push(['RPUSH', [key, ...value.map(String)]])
      }
      else if (type === 'set' && Array.isArray(value)) {
        commands.push(['DEL', [key]])
        if (value.length)
          commands.push(['SADD', [key, ...value.map(String)]])
      }
      else if (type === 'zset' && Array.isArray(value)) {
        const args: string[] = []
        for (const item of value) {
          if (item && typeof item === 'object' && 'score' in item && 'member' in item)
            args.push(String((item as { score: unknown }).score), String((item as { member: unknown }).member))
        }
        commands.push(['DEL', [key]])
        if (args.length)
          commands.push(['ZADD', [key, ...args]])
      }
      else {
        throw new EngineFailure({ message: `Unsupported Redis value format for type "${type}".`, code: 'INVALID_VALUE' })
      }

      await client.send('MULTI', [])
      try {
        for (const [cmd, args] of commands)
          await client.send(cmd, args)
        await applyExpire()
        await client.send('EXEC', [])
      }
      catch (error) {
        await client.send('DISCARD', []).catch(() => {})
        throw error
      }
      return { ok: true }
    },
    async deleteKey(key: string) {
      if (target.readonly)
        throw new EngineFailure({ message: 'This Redis connection is read-only, so keys cannot be deleted.', code: 'READ_ONLY' })
      const deleted = Number(await client.send('DEL', [key]))
      return { deleted }
    },
  }

  const makeSession = (): Session => ({
    async query(text: string): Promise<ResultSet> {
      const tokens = parseRedisCommand(text.trim())
      assertRedisCommandAllowed(tokens, target.readonly)
      const [cmd, ...args] = tokens
      const raw = await client.send(cmd!.toUpperCase(), args)
      return formatRedisResult(raw)
    },
    async *parts(text: string) {
      yield await this.query(text)
    },
    async objects() {
      return []
    },
    async cancel() {},
    async close() {},
  })

  return {
    dialect: 'sqlite',
    nonSql: 'redis',
    version,
    encrypted: target.tls === 'require' || target.tls === 'verify',
    redis,
    async customCatalog(): Promise<Catalog> {
      const dbSize = await client.send('DBSIZE', []).then(v => Number(v)).catch(() => 0)
      return {
        dialect: 'sqlite',
        version,
        schema: `db${target.database || '0'}`,
        schemas: [`db${target.database || '0'}`],
        tables: [{
          schema: `db${target.database || '0'}`,
          name: 'keyspace',
          kind: 'table',
          rows: dbSize,
          bytes: null,
          comment: null,
          primaryKey: ['key'],
          rowid: null,
          columns: [
            { name: 'key', type: 'string', nullable: false, default: null, primaryKey: true, generated: false, autoIncrement: false, options: null, comment: null },
            { name: 'type', type: 'string', nullable: false, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
            { name: 'ttl', type: 'integer', nullable: false, default: null, primaryKey: false, generated: false, autoIncrement: false, options: null, comment: null },
          ],
          indexes: [],
          foreignKeys: [],
        }],
        routines: [],
      }
    },
    async session() {
      return makeSession()
    },
    async close() {
      try { client.close() }
      catch { /* ignore */ }
    },
  }
}
