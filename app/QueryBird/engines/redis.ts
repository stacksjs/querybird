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
  'SCAN', 'DBSIZE', 'INFO', 'PING', 'TIME', 'MEMORY', 'OBJECT', 'CLIENT', 'CONFIG', 'SLOWLOG',
])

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

/** Rule 8 (Section 8): never run KEYS; enforce read-only command allowlist when readonly. */
export function assertRedisCommandAllowed(tokens: string[], readonly: boolean): void {
  const cmd = (tokens[0] ?? '').toUpperCase()
  if (!cmd)
    throw new EngineFailure({ message: 'Enter a Redis command.', code: 'EMPTY' })
  if (cmd === 'KEYS')
    throw new EngineFailure({ message: 'QueryBird refuses KEYS because it blocks Redis servers. Use SCAN instead.', code: 'FORBIDDEN_KEYS' })
  if (readonly && !REDIS_READ_COMMANDS.has(cmd))
    throw new EngineFailure({ message: `This Redis connection is read-only, so ${cmd} is not allowed.`, code: 'READ_ONLY' })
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
  const client = new RedisClient(url, {
    connectionTimeout: 10_000,
    ...(target.tls === 'verify' ? { tls: { rejectUnauthorized: true } } : target.tls === 'require' ? { tls: { rejectUnauthorized: false } } : {}),
  })

  let version = 'Redis'
  try {
    await client.connect()
    const info = String(await client.send('INFO', ['server']) ?? '')
    const match = /redis_version:([^\r\n]+)/.exec(info)
    if (match?.[1])
      version = `Redis ${match[1].trim()}`
  }
  catch (error) {
    try { client.close() }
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
      const keys: RedisKeyEntry[] = []
      for (const key of names) {
        const [type, ttl] = await Promise.all([
          client.send('TYPE', [key]).then(String).catch(() => 'unknown'),
          client.send('TTL', [key]).then(v => Number(v)).catch(() => -1),
        ])
        keys.push({ key, type, ttl })
      }
      return { cursor: nextCursor, keys }
    },
    async getKey(key: string): Promise<RedisKeyDetail> {
      const [type, ttl] = await Promise.all([
        client.send('TYPE', [key]).then(String),
        client.send('TTL', [key]).then(v => Number(v)),
      ])
      const memoryBytes = await client.send('MEMORY', ['USAGE', key]).then(v => v === null ? null : Number(v)).catch(() => null)
      let value: unknown = null
      if (type === 'string')
        value = await client.send('GET', [key])
      else if (type === 'hash')
        value = await client.send('HGETALL', [key])
      else if (type === 'list')
        value = await client.send('LRANGE', [key, '0', '199'])
      else if (type === 'set')
        value = await client.send('SMEMBERS', [key])
      else if (type === 'zset')
        value = await client.send('ZRANGE', [key, '0', '199', 'WITHSCORES'])
      return { key, type, ttl, value, memoryBytes }
    },
    async setKey({ key, type, value, ttl }) {
      if (target.readonly)
        throw new EngineFailure({ message: 'This Redis connection is read-only, so keys cannot be modified.', code: 'READ_ONLY' })
      if (!key)
        throw new EngineFailure({ message: 'Key name is required.', code: 'INCOMPLETE' })

      if (type === 'string') {
        await client.send('SET', [key, String(value ?? '')])
      }
      else if (type === 'hash' && value && typeof value === 'object' && !Array.isArray(value)) {
        await client.send('DEL', [key])
        const pairs: string[] = []
        for (const [k, v] of Object.entries(value as Record<string, unknown>))
          pairs.push(k, String(v ?? ''))
        if (pairs.length)
          await client.send('HSET', [key, ...pairs])
      }
      else if (type === 'list' && Array.isArray(value)) {
        await client.send('DEL', [key])
        if (value.length)
          await client.send('RPUSH', [key, ...value.map(String)])
      }
      else if (type === 'set' && Array.isArray(value)) {
        await client.send('DEL', [key])
        if (value.length)
          await client.send('SADD', [key, ...value.map(String)])
      }
      else if (type === 'zset' && Array.isArray(value)) {
        await client.send('DEL', [key])
        const args: string[] = []
        for (const item of value) {
          if (item && typeof item === 'object' && 'score' in item && 'member' in item)
            args.push(String((item as { score: unknown }).score), String((item as { member: unknown }).member))
        }
        if (args.length)
          await client.send('ZADD', [key, ...args])
      }
      else {
        throw new EngineFailure({ message: `Unsupported Redis value format for type "${type}".`, code: 'INVALID_VALUE' })
      }

      if (ttl !== undefined && ttl !== null) {
        const secs = Math.floor(Number(ttl))
        if (secs > 0)
          await client.send('EXPIRE', [key, String(secs)])
        else if (secs === -1)
          await client.send('PERSIST', [key])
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
