import type { Cell, ResultColumn } from '../engines/types'

export type TableCategory = 'app' | 'trait' | 'framework'

export interface ModelAttributeMeta {
  name: string
  column: string
  type: string
  nullable: boolean
  unique: boolean
  hidden: boolean
  sensitive: boolean
  personal: boolean
  encrypted: boolean
  cast: string | null
  default: string | null
  enumValues?: string[]
  dashboardFormat?: string | null
}

export interface ModelRelationMeta {
  kind: string
  target: string
  targetTable: string
  foreignKey?: string
  pivotTable?: string
  through?: string
  morphName?: string
}

export interface ModelStateMachine {
  initial?: string
  transitions: Record<string, string[]>
}

export interface ModelTraitsMeta {
  softDeletes: boolean
  auditable: boolean
  activityLog: boolean
  uuid: boolean
  timestamps: boolean
  optimisticLocking: boolean
  prunable: boolean
  taggable: boolean
  categorizable: boolean
  commentable: boolean
  likeable: boolean
  belongsToTenant: boolean
}

export interface ProjectModelMeta {
  name: string
  table: string
  primaryKey: string
  file: string
  absoluteFile: string
  source: 'app' | 'default'
  category: TableCategory
  attributes: ModelAttributeMeta[]
  maskedColumns: string[]
  relationships: ModelRelationMeta[]
  scopes: string[]
  states: Record<string, ModelStateMachine>
  traits: ModelTraitsMeta
}

export const FRAMEWORK_TABLES = new Set([
  'migrations',
  'query_logs',
  'jobs',
  'failed_jobs',
  'job_batches',
  'dead_letter_jobs',
  'model_audits',
  'activities',
  'audit_chains',
  'security_events',
  'notifications',
  'notification_deliveries',
  'outbox_messages',
  'webhook_deliveries',
  'app_settings',
  'feature_flags',
  'cache_entries',
  'roles',
  'permissions',
  'role_permissions',
  'user_roles',
  'model_has_roles',
  'model_has_permissions',
  'workflow_executions',
  'workflow_steps',
  'personal_access_tokens',
  'magic_link_tokens',
  'oauth_access_tokens',
  'oauth_clients',
  'oauth_refresh_tokens',
  'sessions',
  'password_resets',
  'errors',
  'releases',
  'social_accounts',
  'passkeys',
])

export const TRAIT_TABLES = new Set([
  'tags',
  'taggables',
  'categories',
  'categorizables',
  'comments',
  'commentables',
  'likes',
  'likeables',
  'attachments',
  'media',
  'notes',
])

export function toSnakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
}

export function pluralizeSnake(name: string): string {
  const snake = toSnakeCase(name)
  if (!snake)
    return snake
  // Already-plural common endings (e.g. "users", "orders") vs singular -ss/-us/-is/-x/-z/-ch/-sh ("address" -> "addresses", "status" -> "statuses")
  if (/(?:ss|us|is|x|z|ch|sh)$/.test(snake))
    return `${snake}es`
  if (snake.endsWith('s'))
    return snake
  if (snake.endsWith('y') && !/[aeiou]y$/.test(snake))
    return `${snake.slice(0, -1)}ies`
  return `${snake}s`
}

export function classifyTable(tableName: string, model?: Pick<ProjectModelMeta, 'source'>): TableCategory {
  const lower = tableName.toLowerCase()
  if (TRAIT_TABLES.has(lower) || lower.endsWith('_taggables') || lower.endsWith('_categorizables'))
    return 'trait'
  if (FRAMEWORK_TABLES.has(lower))
    return 'framework'
  if (model?.source === 'default')
    return 'framework'
  return 'app'
}

/** Rule 10 (Section 9): mask hidden/sensitive/encrypted columns until explicitly revealed. */
export const MASKED_PLACEHOLDER = '••••••••'

/** Well-known credential and secret column names masked by default even on standalone databases without Stacks models. */
export const SENSITIVE_COLUMN_NAMES: readonly string[] = [
  'password',
  'password_hash',
  'passwd',
  'secret',
  'secret_key',
  'client_secret',
  'private_key',
  'api_key',
  'api_secret',
  'access_token',
  'refresh_token',
  'payment_token',
  'remember_token',
  'token_hash',
  'secret_ref',
  'two_factor_secret',
  'recovery_codes',
  'ssn',
  'credit_card',
  'card_number',
  'cvv',
]

const SENSITIVE_COLUMN_SET = new Set<string>(SENSITIVE_COLUMN_NAMES)

export function isSensitiveColumnName(column: string): boolean {
  return SENSITIVE_COLUMN_SET.has(column.toLowerCase())
}

export function maskRowCells(
  columns: ResultColumn[],
  rows: Cell[][],
  maskedColumns: ReadonlySet<string>,
  revealedColumns?: ReadonlySet<string>,
): { rows: Cell[][], maskedIndexes: number[] } {
  if (!maskedColumns.size)
    return { rows, maskedIndexes: [] }
  const maskedIndexes: number[] = []
  for (let i = 0; i < columns.length; i++) {
    const lower = columns[i]!.name.toLowerCase()
    if (maskedColumns.has(lower) && !revealedColumns?.has(lower))
      maskedIndexes.push(i)
  }
  if (!maskedIndexes.length)
    return { rows, maskedIndexes: [] }
  const maskedRows = new Array<Cell[]>(rows.length)
  for (let r = 0; r < rows.length; r++) {
    const src = rows[r]!
    const copy = src.slice()
    for (let k = 0; k < maskedIndexes.length; k++) {
      const idx = maskedIndexes[k]!
      if (copy[idx] !== null && copy[idx] !== undefined)
        copy[idx] = MASKED_PLACEHOLDER
    }
    maskedRows[r] = copy
  }
  return { rows: maskedRows, maskedIndexes }
}

/** Returns legal next states for a given column value from a model's `states` machine. */
export function legalNextStates(model: ProjectModelMeta | undefined, column: string, current: string | null): string[] | null {
  if (!model)
    return null
  const machine = model.states[column] ?? model.states[toSnakeCase(column)]
  if (!machine)
    return null
  if (!current)
    return machine.initial ? [machine.initial] : Object.keys(machine.transitions)
  const next = machine.transitions[current] ?? []
  return [current, ...next.filter(v => v !== current)]
}
