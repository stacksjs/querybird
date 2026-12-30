import type { AccessMode, Engine, Environment } from '../../app/QueryBird/connection'
import type { ConnectionInfo } from '../stores/connections'

/** How things are called on screen, in one place. */
export const ENGINE_NAMES: Record<Engine, string> = {
  sqlite: 'SQLite',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  singlestore: 'SingleStore',
  vitess: 'Vitess',
  turso: 'Turso',
  dynamodb: 'DynamoDB',
  redis: 'Redis',
}
/** The engines this version opens. */
export const OPENS: Engine[] = ['sqlite', 'mysql', 'mariadb', 'postgres', 'singlestore', 'vitess', 'turso', 'dynamodb', 'redis']
export const OPENS_SET: ReadonlySet<Engine> = new Set(OPENS)
export const DEFAULT_PORTS: Partial<Record<Engine, number>> = {
  mysql: 3306,
  mariadb: 3306,
  postgres: 5432,
  singlestore: 3306,
  vitess: 15306,
  turso: 8080,
  dynamodb: 8000,
  redis: 6379,
}

export const ENVIRONMENT_NAMES: Record<Environment, string> = { local: 'Local', staging: 'Staging', production: 'Production', unknown: 'Other' }
export const ENVIRONMENT_ICONS: Record<Environment, string> = { local: 'i-hugeicons-computer', staging: 'i-hugeicons-test-tube-01', production: 'i-hugeicons-square-lock-02', unknown: 'i-hugeicons-database' }
export const ACCESS_NAMES: Record<AccessMode, string> = { readonly: 'Read-only', confirm: 'Asks before writing', full: 'Read and write' }
export const ACCESS_ICONS: Record<AccessMode, string> = { readonly: 'i-hugeicons-view', confirm: 'i-hugeicons-pencil-edit-02', full: 'i-hugeicons-pencil-edit-02' }

/** Where a connection leads, in a few words. */
export function placeOf({ engine, file_path, host, database }: ConnectionInfo): string {
  return engine === 'sqlite' ? file_path ?? '' : [host, database].filter(Boolean).join(' / ')
}

const AGO_UNITS = [['min', 60, 60], ['h', 3600, 24], ['d', 86400, 30]] as const
const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
const US_NUMBER_FMT = new Intl.NumberFormat('en-US')

export function ago(time: string | undefined, now = Date.now()): string {
  if (!time)
    return ''
  const ts = Date.parse(time)
  if (Number.isNaN(ts))
    return ''
  const seconds = (now - ts) / 1000
  if (seconds < 60)
    return 'just now'
  for (let i = 0; i < AGO_UNITS.length; i++) {
    const [unit, size, most] = AGO_UNITS[i]!
    if (seconds < size * most)
      return `${Math.floor(seconds / size)} ${unit} ago`
  }
  return SHORT_DATE_FMT.format(ts)
}

export const fileName = (path: string): string => path.split(/[\\/]/).pop() || path
export const plural = (count: number, one: string, many = `${one}s`): string => `${US_NUMBER_FMT.format(count)} ${count === 1 ? one : many}`
