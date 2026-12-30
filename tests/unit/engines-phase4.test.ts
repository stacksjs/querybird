import { describe, expect, test } from 'bun:test'
import { parseConnectionUrl } from '../../app/QueryBird/connection-url'
import { dynamoConfigOf, marshalItem, openDynamoDB, parsePartiQL, unmarshalItem } from '../../app/QueryBird/engines/dynamodb'
import { assertRedisCommandAllowed, parseRedisCommand, redisUrlOf } from '../../app/QueryBird/engines/redis'
import { assertTursoAllowed, openTurso, tursoEndpointOf } from '../../app/QueryBird/engines/turso'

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

  test('openTurso executes queries over Hrana HTTP and enforces read-only', async () => {
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const body = await req.json() as { requests: Array<{ type: string, stmt?: { sql: string } }> }
        const results = body.requests.map((r) => {
          if (r.type === 'close')
            return { type: 'ok', response: { type: 'close' } }
          const sql = r.stmt?.sql ?? ''
          if (sql.includes('sqlite_version')) {
            return {
              type: 'ok',
              response: {
                type: 'execute',
                result: { cols: [{ name: 'version' }], rows: [[{ type: 'text', value: '3.47.2' }]], affected_row_count: 0, last_insert_rowid: null },
              },
            }
          }
          return {
            type: 'ok',
            response: {
              type: 'execute',
              result: { cols: [{ name: 'id' }, { name: 'big' }], rows: [[{ type: 'integer', value: '1' }, { type: 'integer', value: '9007199254740993' }]], affected_row_count: 0, last_insert_rowid: null },
            },
          }
        })
        return Response.json({ baton: null, base_url: null, results })
      },
    })
    try {
      const conn = await openTurso({ engine: 'turso', host: '127.0.0.1', port: server.port, tls: 'off', readonly: true })
      expect(conn.version).toContain('3.47.2')
      const session = await conn.session()
      const res = await session.query('SELECT id, big FROM items')
      expect(res.rows).toEqual([['1', '9007199254740993']])
      await expect(session.query('DELETE FROM items')).rejects.toThrow(/read-only/)
      await conn.close()
    }
    finally {
      server.stop(true)
    }
  })

  test('openDynamoDB reads catalog, warns on full scan, queries by key, and blocks writes when read-only', async () => {
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const target = req.headers.get('x-amz-target') ?? ''
        if (target.endsWith('ListTables'))
          return Response.json({ TableNames: ['Orders'] })
        if (target.endsWith('DescribeTable')) {
          return Response.json({
            Table: {
              TableName: 'Orders',
              ItemCount: 2,
              TableSizeBytes: 512,
              KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
              AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }],
              GlobalSecondaryIndexes: [{ IndexName: 'gsi_status', KeySchema: [{ AttributeName: 'status', KeyType: 'HASH' }] }],
            },
          })
        }
        if (target.endsWith('Query')) {
          return Response.json({
            Items: [{ pk: { S: 'ORDER#1' }, total: { N: '9007199254740993' } }],
            Count: 1,
            ScannedCount: 1,
          })
        }
        if (target.endsWith('Scan')) {
          return Response.json({
            Items: [{ pk: { S: 'ORDER#1' } }, { pk: { S: 'ORDER#2' } }],
            Count: 2,
            ScannedCount: 2,
          })
        }
        return Response.json({})
      },
    })
    try {
      const conn = await openDynamoDB({ engine: 'dynamodb', host: '127.0.0.1', port: server.port, tls: 'off', readonly: true })
      const catalog = await conn.customCatalog!()
      expect(catalog.tables.map(t => t.name)).toEqual(['Orders'])
      expect(catalog.tables[0]!.indexes.map(i => i.name)).toEqual(['gsi_status'])
      await expect(conn.dynamo!.queryItems({ table: 'Orders' })).rejects.toThrow(/full table scan/)
      const indexed = await conn.dynamo!.queryItems({ table: 'Orders', partitionKey: { name: 'pk', value: 'ORDER#1', type: 'S' } })
      expect(indexed.isFullScan).toBe(false)
      expect(indexed.items).toEqual([{ pk: 'ORDER#1', total: '9007199254740993' }])
      const scanned = await conn.dynamo!.queryItems({ table: 'Orders', allowFullScan: true })
      expect(scanned.isFullScan).toBe(true)
      expect(scanned.count).toBe(2)
      await expect(conn.dynamo!.putItem('Orders', { pk: 'ORDER#3' })).rejects.toThrow(/read-only/)
      await conn.close()
    }
    finally {
      server.stop(true)
    }
  })
})
