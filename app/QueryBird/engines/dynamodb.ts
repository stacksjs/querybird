import type { Catalog, ConnectionTarget, EngineConnection, ResultColumn, ResultSet, Session, Value } from './types'
import { Buffer } from 'node:buffer'
import { DynamoDBClient } from 'bun-query-builder'
import { EngineFailure } from './errors'

export interface DynamoQueryRequest {
  table: string
  indexName?: string
  partitionKey?: { name: string, value: string, type?: 'S' | 'N' }
  sortKey?: { name: string, op: '=' | '<' | '<=' | '>' | '>=' | 'begins_with', value: string, type?: 'S' | 'N' }
  limit?: number
  allowFullScan?: boolean
  exclusiveStartKey?: Record<string, unknown>
}

export interface DynamoQueryResponse {
  items: Record<string, unknown>[]
  count: number
  scannedCount: number
  isFullScan: boolean
  lastEvaluatedKey?: Record<string, unknown>
}

export interface DynamoApi {
  queryItems: (req: DynamoQueryRequest) => Promise<DynamoQueryResponse>
  putItem: (table: string, item: Record<string, unknown>) => Promise<{ ok: true }>
  deleteItem: (table: string, key: Record<string, unknown>) => Promise<{ ok: true }>
}

/** Unmarshal a DynamoDB AttributeValue map while keeping numbers as exact strings (Rule 8). */
export function unmarshalValue(av: Record<string, unknown>): unknown {
  if ('S' in av) return String(av.S)
  if ('N' in av) return String(av.N)
  if ('BOOL' in av) return Boolean(av.BOOL)
  if ('NULL' in av) return null
  if ('B' in av) return String(av.B)
  if ('SS' in av && Array.isArray(av.SS)) return av.SS.map(String)
  if ('NS' in av && Array.isArray(av.NS)) return av.NS.map(String)
  if ('BS' in av && Array.isArray(av.BS)) return av.BS.map(String)
  if ('L' in av && Array.isArray(av.L)) return av.L.map(v => unmarshalValue(v as Record<string, unknown>))
  if ('M' in av && av.M && typeof av.M === 'object') return unmarshalItem(av.M as Record<string, Record<string, unknown>>)
  return av
}

export function unmarshalItem(item: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(item))
    out[k] = v && typeof v === 'object' ? unmarshalValue(v) : v
  return out
}

export function marshalValue(value: unknown, hint?: 'S' | 'N' | 'B'): Record<string, unknown> {
  if (value === null || value === undefined) return { NULL: true }
  if (typeof value === 'boolean') return { BOOL: value }
  if (typeof value === 'number' || typeof value === 'bigint') return { N: String(value) }
  if (typeof value === 'string' && hint === 'N' && /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value.trim()))
    return { N: value.trim() }
  if (typeof value === 'string' && hint === 'B')
    return { B: value }
  if (value instanceof Uint8Array) return { B: Buffer.from(value).toString('base64') }
  if (Array.isArray(value)) return { L: value.map(v => marshalValue(v)) }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    // Preserve explicit DynamoDB typed AttributeValue envelopes if provided (e.g. { N: "9007199254740993" }, { SS: [...] }).
    const keys = Object.keys(obj)
    if (keys.length === 1 && ['S', 'N', 'B', 'BOOL', 'NULL', 'SS', 'NS', 'BS', 'L', 'M'].includes(keys[0]!))
      return obj
    return { M: marshalItem(obj) }
  }
  return { S: String(value) }
}

export function marshalItem(obj: Record<string, unknown>, keyTypes?: Map<string, 'S' | 'N' | 'B'>): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const [k, v] of Object.entries(obj))
    out[k] = marshalValue(v, keyTypes?.get(k))
  return out
}

/** True when a PartiQL statement is a write (INSERT, UPDATE, DELETE). */
export function isPartiQLWrite(sql: string): boolean {
  return /^\s*(?:INSERT|UPDATE|DELETE)\b/i.test(sql.trim())
}

/** Parse basic PartiQL `SELECT ... FROM "Table" [WHERE key = 'val'] [LIMIT n]` into a DynamoQueryRequest. */
export function parsePartiQL(sql: string): DynamoQueryRequest | null {
  const allowFullScan = /\/\*\s*allow[-_\s]?full[-_\s]?scan\s*\*\//i.test(sql)
  const trimmed = sql.replace(/\/\*[\s\S]*?\*\//g, '').trim().replace(/;+\s*$/, '')
  const match = /^SELECT\s+[\s\S]+?\s+FROM\s+["`]?([\w.-]+)["`]?(?:\s+WHERE\s+["`]?([\w.-]+)["`]?\s*=\s*(?:'((?:[^']|'')*)'|(-?\d+(?:\.\d+)?)))?(?:\s+LIMIT\s+(\d+))?$/i.exec(trimmed)
  if (!match)
    return null
  const table = match[1]!
  const keyName = match[2]
  const strVal = match[3]
  const numVal = match[4]
  const limit = match[5] ? Number(match[5]) : 100
  return {
    table,
    ...(keyName ? { partitionKey: { name: keyName, value: strVal !== undefined ? strVal.replace(/''/g, '\'') : numVal!, type: strVal !== undefined ? 'S' : 'N' } } : {}),
    limit,
    allowFullScan,
  }
}

export function dynamoConfigOf(target: ConnectionTarget): { region: string, endpoint?: string, credentials?: { accessKeyId: string, secretAccessKey: string } } {
  const host = (target.host ?? '').trim()
  const isEndpoint = /^(?:https?:\/\/|localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+)/i.test(host) || Boolean(target.port)
  const region = target.database?.trim() || (!isEndpoint && host ? host : 'us-east-1')
  const endpoint = isEndpoint
    ? (/^https?:\/\//i.test(host) ? host : `${target.tls === 'off' ? 'http' : 'https'}://${host || '127.0.0.1'}${target.port ? `:${target.port}` : ':8000'}`)
    : undefined
  const credentials = target.username && target.password
    ? { accessKeyId: target.username, secretAccessKey: target.password }
    : (endpoint ? { accessKeyId: target.username || 'local', secretAccessKey: target.password || 'local' } : undefined)
  return { region, ...(endpoint ? { endpoint } : {}), ...(credentials ? { credentials } : {}) }
}

function itemsToResultSet(items: Record<string, unknown>[]): ResultSet {
  if (!items.length)
    return { columns: [], rows: [], affected: null }
  const keySet = new Set<string>()
  for (const item of items) {
    for (const k of Object.keys(item))
      keySet.add(k)
  }
  const colNames = [...keySet]
  const columns: ResultColumn[] = colNames.map(name => ({ name, type: 'attribute', kind: 'text' }))
  const rows: Value[][] = items.map(item => colNames.map((name) => {
    const val = item[name]
    if (val === null || val === undefined)
      return null
    return typeof val === 'object' ? JSON.stringify(val) : String(val)
  }))
  return { columns, rows, affected: null }
}

/** Opens DynamoDB (AWS or local emulator) via bun-query-builder's zero-dependency SigV4 DynamoDBClient. */
export async function openDynamoDB(target: ConnectionTarget): Promise<EngineConnection> {
  const config = dynamoConfigOf(target)
  const client = new DynamoDBClient(config)

  try {
    await client.listTables({ Limit: 1 })
  }
  catch (error) {
    throw new EngineFailure({
      message: `Could not reach DynamoDB (${config.endpoint || config.region}): ${(error as Error).message}`,
      code: 'UNREACHABLE',
    })
  }

  const tableKeyTypes = new Map<string, Map<string, 'S' | 'N' | 'B'>>()

  async function keyTypesFor(table: string): Promise<Map<string, 'S' | 'N' | 'B'>> {
    const cached = tableKeyTypes.get(table)
    if (cached)
      return cached
    const map = new Map<string, 'S' | 'N' | 'B'>()
    try {
      const desc = await client.describeTable(table) as { Table?: { AttributeDefinitions?: Array<{ AttributeName: string, AttributeType: string }> } }
      for (const def of desc.Table?.AttributeDefinitions ?? []) {
        if (def.AttributeType === 'S' || def.AttributeType === 'N' || def.AttributeType === 'B')
          map.set(def.AttributeName, def.AttributeType)
      }
    }
    catch { /* ignore */ }
    tableKeyTypes.set(table, map)
    return map
  }

  const dynamo: DynamoApi = {
    async queryItems(req: DynamoQueryRequest): Promise<DynamoQueryResponse> {
      const limit = Math.min(Math.max(1, Number(req.limit) || 100), 500)
      if (req.partitionKey?.name && req.partitionKey.value !== '') {
        const names: Record<string, string> = { '#pk': req.partitionKey.name }
        const values: Record<string, unknown> = { ':pk': req.partitionKey.type === 'N' ? { N: req.partitionKey.value } : { S: req.partitionKey.value } }
        let keyCondition = '#pk = :pk'
        if (req.sortKey?.name && req.sortKey.value !== '') {
          names['#sk'] = req.sortKey.name
          values[':sk'] = req.sortKey.type === 'N' ? { N: req.sortKey.value } : { S: req.sortKey.value }
          keyCondition += req.sortKey.op === 'begins_with'
            ? ' AND begins_with(#sk, :sk)'
            : ` AND #sk ${req.sortKey.op} :sk`
        }
        const out = await client.query({
          TableName: req.table,
          ...(req.indexName ? { IndexName: req.indexName } : {}),
          KeyConditionExpression: keyCondition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          Limit: limit,
          ...(req.exclusiveStartKey ? { ExclusiveStartKey: req.exclusiveStartKey } : {}),
        })
        return {
          items: (out.Items ?? []).map(item => unmarshalItem(item)),
          count: out.Count ?? 0,
          scannedCount: out.ScannedCount ?? 0,
          isFullScan: false,
          ...(out.LastEvaluatedKey ? { lastEvaluatedKey: out.LastEvaluatedKey } : {}),
        }
      }

      if (!req.allowFullScan)
        throw new EngineFailure({ message: 'Running without a Partition Key performs a full table scan. Confirm full scan to proceed.', code: 'FULL_SCAN_WARNING' })

      const out = await client.scan({
        TableName: req.table,
        ...(req.indexName ? { IndexName: req.indexName } : {}),
        Limit: limit,
        ...(req.exclusiveStartKey ? { ExclusiveStartKey: req.exclusiveStartKey } : {}),
      })
      return {
        items: (out.Items ?? []).map(item => unmarshalItem(item)),
        count: out.Count ?? 0,
        scannedCount: out.ScannedCount ?? 0,
        isFullScan: true,
        ...(out.LastEvaluatedKey ? { lastEvaluatedKey: out.LastEvaluatedKey } : {}),
      }
    },
    async putItem(table: string, item: Record<string, unknown>) {
      if (target.readonly)
        throw new EngineFailure({ message: 'This DynamoDB connection is read-only, so items cannot be written.', code: 'READ_ONLY' })
      const keyTypes = await keyTypesFor(table)
      await client.putItem({ TableName: table, Item: marshalItem(item, keyTypes) })
      return { ok: true }
    },
    async deleteItem(table: string, key: Record<string, unknown>) {
      if (target.readonly)
        throw new EngineFailure({ message: 'This DynamoDB connection is read-only, so items cannot be deleted.', code: 'READ_ONLY' })
      const keyTypes = await keyTypesFor(table)
      await client.deleteItem({ TableName: table, Key: marshalItem(key, keyTypes) })
      return { ok: true }
    },
  }

  const makeSession = (): Session => ({
    async query(text: string): Promise<ResultSet> {
      if (isPartiQLWrite(text)) {
        if (target.readonly)
          throw new EngineFailure({ message: 'This DynamoDB connection is read-only, so PartiQL writes are refused.', code: 'READ_ONLY' })
        throw new EngineFailure({ message: 'Use the DynamoDB Item editor for PutItem and DeleteItem writes.', code: 'PARTIQL_UNSUPPORTED' })
      }
      const parsed = parsePartiQL(text)
      if (!parsed)
        throw new EngineFailure({ message: 'Use PartiQL SELECT * FROM "TableName" [WHERE pk = \'value\'] [LIMIT 50] or the DynamoDB Item browser.', code: 'PARTIQL_UNSUPPORTED' })
      const res = await dynamo.queryItems(parsed)
      return itemsToResultSet(res.items)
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
    nonSql: 'dynamodb',
    version: config.endpoint ? `DynamoDB Local (${config.region})` : `DynamoDB (${config.region})`,
    encrypted: !config.endpoint || config.endpoint.startsWith('https://'),
    dynamo,
    async customCatalog(): Promise<Catalog> {
      const tableNames: string[] = []
      let exclusiveStartTableName: string | undefined
      for (let page = 0; page < 25; page++) {
        const listed = await client.listTables(exclusiveStartTableName ? { ExclusiveStartTableName: exclusiveStartTableName } : undefined)
        for (const name of listed.TableNames ?? [])
          tableNames.push(name)
        exclusiveStartTableName = listed.LastEvaluatedTableName
        if (!exclusiveStartTableName)
          break
      }
      const tables: Catalog['tables'] = new Array(tableNames.length)
      const CONCURRENCY = 8
      for (let i = 0; i < tableNames.length; i += CONCURRENCY) {
        const batch = tableNames.slice(i, i + CONCURRENCY)
        const described = await Promise.all(batch.map(async (name) => {
          let rows: number | null = null
          let size: number | null = null
          const columns: Catalog['tables'][number]['columns'] = []
          const indexes: Catalog['tables'][number]['indexes'] = []
          try {
            const desc = await client.describeTable(name) as { Table?: Record<string, unknown> }
            const tbl = desc.Table
            if (tbl) {
              rows = typeof tbl.ItemCount === 'number' ? tbl.ItemCount : null
              size = typeof tbl.TableSizeBytes === 'number' ? tbl.TableSizeBytes : null
              const keySchema = Array.isArray(tbl.KeySchema) ? tbl.KeySchema as Array<{ AttributeName: string, KeyType: string }> : []
              const attrDefs = Array.isArray(tbl.AttributeDefinitions) ? tbl.AttributeDefinitions as Array<{ AttributeName: string, AttributeType: string }> : []
              const typeMap = new Map(attrDefs.map(a => [a.AttributeName, a.AttributeType]))
              const cachedTypes = new Map<string, 'S' | 'N' | 'B'>()
              for (const def of attrDefs) {
                if (def.AttributeType === 'S' || def.AttributeType === 'N' || def.AttributeType === 'B')
                  cachedTypes.set(def.AttributeName, def.AttributeType)
              }
              tableKeyTypes.set(name, cachedTypes)
              for (const ks of keySchema) {
                columns.push({
                  name: ks.AttributeName,
                  type: `${typeMap.get(ks.AttributeName) ?? 'S'} (${ks.KeyType})`,
                  nullable: false,
                  default: null,
                  primaryKey: true,
                  generated: false,
                  autoIncrement: false,
                  options: null,
                  comment: null,
                })
              }
              const gsis = Array.isArray(tbl.GlobalSecondaryIndexes) ? tbl.GlobalSecondaryIndexes as Array<{ IndexName: string, KeySchema?: Array<{ AttributeName: string }> }> : []
              for (const gsi of gsis)
                indexes.push({ name: gsi.IndexName, columns: (gsi.KeySchema ?? []).map(k => k.AttributeName), unique: false, primary: false, partial: false, method: 'GSI' })
              const lsis = Array.isArray(tbl.LocalSecondaryIndexes) ? tbl.LocalSecondaryIndexes as Array<{ IndexName: string, KeySchema?: Array<{ AttributeName: string }> }> : []
              for (const lsi of lsis)
                indexes.push({ name: lsi.IndexName, columns: (lsi.KeySchema ?? []).map(k => k.AttributeName), unique: false, primary: false, partial: false, method: 'LSI' })
            }
          }
          catch { /* best-effort describe */ }
          return {
            schema: config.region,
            name,
            kind: 'table' as const,
            rows,
            bytes: size,
            comment: null,
            primaryKey: columns.filter(c => c.primaryKey).map(c => c.name),
            rowid: null,
            columns,
            indexes,
            foreignKeys: [],
          }
        }))
        for (let j = 0; j < described.length; j++)
          tables[i + j] = described[j]!
      }
      return {
        dialect: 'sqlite',
        version: config.endpoint ? `DynamoDB Local (${config.region})` : `DynamoDB (${config.region})`,
        schema: config.region,
        schemas: [config.region],
        tables,
        routines: [],
      }
    },
    async session() {
      return makeSession()
    },
    async close() {},
  }
}
