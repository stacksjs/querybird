import type { Engine, Environment } from './connection'

export interface ConnectionFields {
  engine: Engine
  name: string
  host?: string
  port?: number
  username?: string
  password?: string
  database?: string
  filePath?: string
  tlsMode?: 'off' | 'prefer' | 'require' | 'verify'
  environment: Environment
}

const SCHEMES: Record<string, Engine> = {
  postgres: 'postgres', postgresql: 'postgres', pgsql: 'postgres',
  mysql: 'mysql', mysql2: 'mysql', mariadb: 'mariadb',
  singlestore: 'singlestore', memsql: 'singlestore',
  vitess: 'vitess',
  libsql: 'turso', turso: 'turso',
  dynamodb: 'dynamodb',
  redis: 'redis', rediss: 'redis', valkey: 'redis',
  sqlite: 'sqlite', sqlite3: 'sqlite', file: 'sqlite',
}

const TLS: Record<string, ConnectionFields['tlsMode']> = {
  'disable': 'off', 'disabled': 'off', 'allow': 'prefer', 'prefer': 'prefer', 'preferred': 'prefer', 'require': 'require', 'required': 'require',
  'verify-ca': 'verify', 'verify_ca': 'verify', 'verify-full': 'verify', 'verify_identity': 'verify',
}

/** Everything a pasted database address or `.env` snippet says, or null when it is not one. */
export function parseConnectionUrl(text: string): ConnectionFields | null {
  const trimmed = text.trim()
  if (!trimmed)
    return null
  const fromEnv = parseEnvBlock(trimmed)
  if (fromEnv)
    return fromEnv
  const unwrapped = trimmed.replace(/^(?:export\s+)?[A-Z_][A-Z0-9_]*\s*=\s*/, '')
  const address = unwrapped.trim().replace(/^["']|["']$/g, '')
  const scheme = /^([a-z][a-z\d]*):/i.exec(address)?.[1]?.toLowerCase()
  if (!scheme)
    return /\.(?:sqlite3?|db3?)$/i.test(address) ? fileFields(address) : null
  const engine = SCHEMES[scheme]
  if (!engine)
    return null
  if (engine === 'sqlite')
    return fileFields(decode(address.slice(scheme.length + 1).replace(/^\/\/(?=\/|[^/])/, '').split('?')[0]!))

  // As a web address, so a host with a port or an IPv6 one is read by the same rules everywhere.
  let url: URL
  try {
    url = new URL(`http:${address.slice(scheme.length + 1)}`)
  }
  catch {
    return null
  }
  if (!url.hostname)
    return null
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const database = decode(url.pathname.slice(1))
  const tls = url.searchParams.get('sslmode') ?? url.searchParams.get('ssl-mode')
  const tlsMode = tls && TLS[tls.toLowerCase()]
    ? TLS[tls.toLowerCase()]
    : (scheme === 'rediss' || scheme === 'libsql' || scheme === 'turso' ? 'require' : undefined)
  // `new URL` drops port 80, the default of the scheme borrowed above.
  const port = Number(url.port || /@?[^/@]*:80(?=[/?]|$)/.test(address) && 80) || undefined
  const authToken = engine === 'turso' ? (url.searchParams.get('authToken') ?? url.searchParams.get('auth_token') ?? undefined) : undefined
  const password = url.password ? decode(url.password) : authToken
  return {
    engine,
    name: database || host,
    host,
    ...(port ? { port } : {}),
    ...(url.username ? { username: decode(url.username) } : {}),
    ...(password ? { password } : {}),
    ...(database ? { database } : {}),
    ...(tlsMode ? { tlsMode } : {}),
    environment: guessEnvironment(host, database),
  }
}

const ENV_ENGINES: Record<string, Engine> = { ...SCHEMES, pg: 'postgres' }

/** Reads a pasted `.env` snippet with `DB_*`, `PG*`, or `DATABASE_URL` lines. */
function parseEnvBlock(text: string): ConnectionFields | null {
  if (!text.includes('\n'))
    return null
  const values = new Map<string, string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#'))
      continue
    const match = /^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match)
      continue
    const value = match[2]!.trim().replace(/^["']|["']$/g, '')
    if (value)
      values.set(match[1]!, value)
  }
  for (const key of ['DATABASE_URL', 'DB_URL', 'POSTGRES_URL', 'MYSQL_URL', 'REDIS_URL', 'TURSO_DATABASE_URL', 'LIBSQL_URL']) {
    const url = values.get(key)
    if (url) {
      const parsed = parseConnectionUrl(url)
      if (parsed) {
        if (parsed.engine === 'turso' && !parsed.password) {
          const token = values.get('TURSO_AUTH_TOKEN') ?? values.get('LIBSQL_AUTH_TOKEN')
          if (token)
            parsed.password = token
        }
        return parsed
      }
    }
  }
  if (values.has('DYNAMODB_ENDPOINT') || values.has('AWS_DYNAMODB_ENDPOINT')) {
    const endpoint = values.get('DYNAMODB_ENDPOINT') ?? values.get('AWS_DYNAMODB_ENDPOINT')!
    const region = values.get('DYNAMODB_REGION') ?? values.get('AWS_REGION') ?? 'us-east-1'
    const accessKey = values.get('DYNAMODB_ACCESS_KEY_ID') ?? values.get('AWS_ACCESS_KEY_ID')
    const secretKey = values.get('DYNAMODB_SECRET_ACCESS_KEY') ?? values.get('AWS_SECRET_ACCESS_KEY')
    return {
      engine: 'dynamodb',
      name: `DynamoDB (${region})`,
      host: endpoint,
      database: region,
      ...(accessKey ? { username: accessKey } : {}),
      ...(secretKey ? { password: secretKey } : {}),
      tlsMode: endpoint.startsWith('http://') ? 'off' : 'require',
      environment: guessEnvironment(endpoint, region),
    }
  }
  const rawEngine = (values.get('DB_CONNECTION') ?? values.get('DB_DRIVER') ?? values.get('DATABASE_DRIVER') ?? '').toLowerCase()
  const engine = ENV_ENGINES[rawEngine] ?? (values.has('PGHOST') || values.has('PGDATABASE') ? 'postgres' : undefined)
  if (!engine)
    return null
  if (engine === 'sqlite') {
    const path = values.get('DB_DATABASE_PATH') ?? values.get('DB_DATABASE')
    return path ? fileFields(path) : null
  }
  const host = values.get('DB_HOST') ?? values.get('PGHOST')
  const database = values.get('DB_DATABASE') ?? values.get('DB_NAME') ?? values.get('PGDATABASE')
  if (!host && !database)
    return null
  const port = Number(values.get('DB_PORT') ?? values.get('PGPORT')) || undefined
  const username = values.get('DB_USERNAME') ?? values.get('DB_USER') ?? values.get('PGUSER')
  const password = values.get('DB_PASSWORD') ?? values.get('PGPASSWORD')
  const tls = (values.get('DB_SSLMODE') ?? values.get('PGSSLMODE') ?? '').toLowerCase()
  return {
    engine,
    name: database || host || engine,
    ...(host ? { host } : {}),
    ...(port ? { port } : {}),
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    ...(database ? { database } : {}),
    ...(tls && TLS[tls] ? { tlsMode: TLS[tls] } : {}),
    environment: guessEnvironment(host, database ?? ''),
  }
}

/** Only this computer is certainly local. A name with "prod" in it is treated as production until someone says otherwise. */
export function guessEnvironment(host: string | undefined, ...names: string[]): Environment {
  const text = [host, ...names].join(' ').toLowerCase()
  if (/\bprod(?:uction)?\b|[-_.]prod|prod[-_.]/.test(text))
    return 'production'
  if (/\bstag(?:e|ing)\b|[-_.]staging|staging[-_.]/.test(text))
    return 'staging'
  return !host || /^(?:localhost|127\.\d+\.\d+\.\d+|::1|.*\.(?:localhost|test))$/i.test(host) ? 'local' : 'unknown'
}

function fileFields(filePath: string): ConnectionFields {
  return { engine: 'sqlite', name: filePath.split(/[\\/]/).pop() || filePath, filePath, environment: 'local' }
}

/** A password pasted without encoding its `%` is taken as written. */
function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  }
  catch {
    return value
  }
}
