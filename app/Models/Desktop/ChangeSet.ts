import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { CHANGE_SET_STATUSES } from '../../QueryBird/workspace'

/** Staged edits reviewed as SQL and applied in one transaction. */
export default defineModel({
  name: 'ChangeSet',
  table: 'change_sets',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'change_sets_connection_id_status_index', columns: ['connection_id', 'status'] },
    { name: 'change_sets_status_applied_at_index', columns: ['status', 'applied_at'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Connection', 'WorkspaceTab'],
  hasMany: ['ChangeOperation'],

  states: {
    status: {
      initial: 'draft',
      transitions: {
        draft: ['applying', 'discarded'],
        applying: ['applied', 'failed'],
        failed: ['applying', 'discarded'],
      },
    },
  },

  attributes: {
    status: {
      required: true,
      fillable: true,
      default: 'draft',
      validation: { rule: schema.enum(CHANGE_SET_STATUSES).required() },
      factory: () => 'draft',
    },
    sql: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
    appliedAt: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(30).optional() },
    },
    errorMessage: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
  },
} as const)
