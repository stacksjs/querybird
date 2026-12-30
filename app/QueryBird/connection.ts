/** The values a connection's choices can take, for the model, the form and the engines. */
export const ENGINES = ['sqlite', 'mysql', 'mariadb', 'postgres', 'singlestore', 'vitess', 'turso', 'dynamodb', 'redis'] as const
export type Engine = typeof ENGINES[number]

export const CONNECTION_SOURCES = ['manual', 'project', 'server', 'url', 'file'] as const
export const ENVIRONMENTS = ['local', 'staging', 'production', 'unknown'] as const
export const TLS_MODES = ['off', 'prefer', 'require', 'verify'] as const
export const SSH_AUTH_MODES = ['agent', 'key', 'password'] as const
export const ACCESS_MODES = ['readonly', 'confirm', 'full'] as const
export const AI_ACCESS = ['off', 'schema', 'rows'] as const
export const MCP_ACCESS = ['off', 'read', 'write'] as const
export const BADGE_COLORS = ['teal', 'green', 'amber', 'coral', 'purple', 'slate'] as const

export type Environment = typeof ENVIRONMENTS[number]
export type AccessMode = typeof ACCESS_MODES[number]
export type BadgeColor = typeof BADGE_COLORS[number]

/** A value from outside as an environment; anything unrecognised is `unknown`, never `local`. */
export function environmentOf(value: unknown): Environment {
  return ENVIRONMENTS.find(name => name === value) ?? 'unknown'
}

/** What a new connection may do: production starts read-only, everything else asks before writing. */
export function startingAccessMode(environment: Environment): AccessMode {
  return environment === 'production' ? 'readonly' : 'confirm'
}
