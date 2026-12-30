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
  postgres: 'postgres', postgresql: 'postgres', pgsql: 'postgres', mysql: 'mysql', mysql2: 'mysql', mariadb: 'mariadb', sqlite: 'sqlite', sqlite3: 'sqlite', file: 'sqlite',
}

const TLS: Record<string, ConnectionFields['tlsMode']> = {
  'disable': 'off', 'disabled': 'off', 'allow': 'prefer', 'prefer': 'prefer', 'preferred': 'prefer', 'require': 'require', 'required': 'require',
  'verify-ca': 'verify', 'verify_ca': 'verify', 'verify-full': 'verify', 'verify_identity': 'verify',
}

/** Everything a pasted database address says, or null when it is not one. */
export function parseConnectionUrl(text: string): ConnectionFields | null {
  const address = text.trim().replace(/^["']|["']$/g, '')
  const scheme = /^([a-z][a-z\d]*):/i.exec(address)?.[1]?.toLowerCase()
  if (!scheme) {
    return /\.(?:sqlite3?|db3?)$/i.test(address) ? fileFields(address) : null
  }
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
  // `new URL` drops port 80, the default of the scheme borrowed above.
  const port = Number(url.port || /@?[^/@]*:80(?=[/?]|$)/.test(address) && 80) || undefined
  return {
    engine,
    name: database || host,
    host,
    ...(port ? { port } : {}),
    ...(url.username ? { username: decode(url.username) } : {}),
    ...(url.password ? { password: decode(url.password) } : {}),
    ...(database ? { database } : {}),
    ...(tls && TLS[tls.toLowerCase()] ? { tlsMode: TLS[tls.toLowerCase()] } : {}),
    environment: guessEnvironment(host, database),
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
