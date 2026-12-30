import { describe, expect, test } from 'bun:test'
import { parseConnectionUrl } from '../../app/QueryBird/connection-url'
import { dynamoConfigOf, marshalItem, parsePartiQL, unmarshalItem } from '../../app/QueryBird/engines/dynamodb'
import { assertRedisCommandAllowed, parseRedisCommand, redisUrlOf } from '../../app/QueryBird/engines/redis'
import { assertTursoAllowed, tursoEndpointOf } from '../../app/QueryBird/engines/turso'

describe('Phase 4 engine adapters (Turso, Redis, DynamoDB, SingleStore, Vitess)', () => {
  test('Turso resolves endpoints and blocks unsupported remote statements and read-only writes', () => {
    expect(tursoEndpointOf({ engine: 'turso', host: 'shop.turso.io', tls: 'require', readonly: false })).toBe('https://shop.turso.io')
    expect(tursoEndpointOf({ engine: 'turso', host: '127.0.0.1', port: 8080, tls: 'off', readonly: false })).toBe('http://127.0.0.1:8080')
    expect(tursoEndpointOf({ engine: 'turso', host: 'libsql://my-db.turso.io', tls: 'prefer', readonly: false })).toBe('libsql://my-db.turso.io')

    expect(() => assertTursoAllowed('VACUUM', false)).toThrow(/VACUUM/)
    expect(() => assertTursoAllowed('ATTACH DATABASE "x.db" AS x', false)).toThrow(/ATTACH/)
    expect(() => assertTursoAllowed('PRAGMA journal_mode = WAL', false)).toThrow(/PRAGMA/)
    expect(() => assertTursoAllowed('PRAGMA table_info(orders)', true)).not.toThrow()
    expect(() => assertTursoAllowed('DELETE FROM orders WHERE id = 1', true)).toThrow(/read-only/)
  })

  test('Redis parses commands, always refuses KEYS, and enforces read-only allowlist', () => {
    expect(parseRedisCommand('SET "my key" "hello world" EX 60')).toEqual(['SET', 'my key', 'hello world', 'EX', '60'])
    expect(() => assertRedisCommandAllowed(['KEYS', '*'], false)).toThrow(/SCAN/)
    expect(() => assertRedisCommandAllowed(['GET', 'user:1'], true)).not.toThrow()
    expect(() => assertRedisCommandAllowed(['SCAN', '0', 'MATCH', 'user:*'], true)).not.toThrow()
    expect(() => assertRedisCommandAllowed(['SET', 'user:1', 'x'], true)).toThrow(/read-only/)
    expect(() => assertRedisCommandAllowed(['FLUSHALL'], true)).toThrow(/read-only/)
    expect(redisUrlOf({ engine: 'redis', host: '127.0.0.1', port: 6379, database: '2', tls: 'off', readonly: false })).toBe('redis://127.0.0.1:6379/2')
    expect(redisUrlOf({ engine: 'redis', host: 'cache.example.com', port: 6380, password: 'secret', tls: 'require', readonly: false })).toBe('rediss://:secret@cache.example.com:6380')
  })

  test('DynamoDB marshals/unmarshals with exact numeric strings and parses PartiQL', () => {
    const raw = {
      pk: { S: 'ORDER#1' },
      total: { N: '9007199254740993' },
      paid: { BOOL: true },
      note: { NULL: true },
      meta: { M: { tags: { SS: ['vip', 'rush'] } } },
    }
    const decoded = unmarshalItem(raw)
    expect(decoded).toEqual({
      pk: 'ORDER#1',
      total: '9007199254740993',
      paid: true,
      note: null,
      meta: { tags: ['vip', 'rush'] },
    })

    const encoded = marshalItem({ pk: 'ORDER#1', count: 42, ok: false, empty: null })
    expect(encoded).toEqual({
      pk: { S: 'ORDER#1' },
      count: { N: '42' },
      ok: { BOOL: false },
      empty: { NULL: true },
    })

    expect(parsePartiQL(`SELECT * FROM "Orders" WHERE pk = 'ORDER#1' LIMIT 25`)).toEqual({
      table: 'Orders',
      partitionKey: { name: 'pk', value: 'ORDER#1', type: 'S' },
      limit: 25,
      allowFullScan: false,
    })
    expect(parsePartiQL('SELECT * FROM Users LIMIT 10')?.allowFullScan).toBe(true)

    expect(dynamoConfigOf({ engine: 'dynamodb', host: '127.0.0.1', port: 8000, tls: 'off', readonly: false })).toMatchObject({
      region: 'us-east-1',
      endpoint: 'http://127.0.0.1:8000',
    })
    expect(dynamoConfigOf({ engine: 'dynamodb', host: 'eu-west-1', tls: 'require', readonly: false })).toEqual({
      region: 'eu-west-1',
    })
  })

  test('connection URL parser recognizes Phase 4 engine schemes', () => {
    expect(parseConnectionUrl('rediss://:pass@cache.internal:6380/0')).toMatchObject({ engine: 'redis', host: 'cache.internal', port: 6380, tlsMode: 'require' })
    expect(parseConnectionUrl('libsql://shop-org.turso.io')).toMatchObject({ engine: 'turso', host: 'shop-org.turso.io', tlsMode: 'require' })
    expect(parseConnectionUrl('vitess://vt@127.0.0.1:15306/commerce')).toMatchObject({ engine: 'vitess', port: 15306, database: 'commerce' })
    expect(parseConnectionUrl('singlestore://root:pw@127.0.0.1:3306/analytics')).toMatchObject({ engine: 'singlestore', port: 3306, database: 'analytics' })
  })
})
