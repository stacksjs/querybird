import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { CHANGE_OPERATION_KINDS } from '../../QueryBird/workspace'

/** One staged row insert, update or delete. Row values are encrypted at rest and cleared after undo closes. */
export default defineModel({
  name: 'ChangeOperation',
  table: 'change_operations',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'change_operations_change_set_id_position_index', columns: ['change_set_id', 'position'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['ChangeSet'],

  attributes: {
    kind: {
      required: true,
      fillable: true,
      validation: { rule: schema.enum(CHANGE_OPERATION_KINDS).required() },
      factory: () => 'update',
    },
    schemaName: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(128).optional() },
    },
    tableName: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(255) },
      factory: () => 'orders',
    },
    rowKey: {
      required: false,
      fillable: true,
      encrypted: true,
      validation: { rule: schema.string().optional() },
    },
    before: {
      required: false,
      fillable: true,
      encrypted: true,
      validation: { rule: schema.string().optional() },
    },
    after: {
      required: false,
      fillable: true,
      encrypted: true,
      validation: { rule: schema.string().optional() },
    },
    position: {
      required: true,
      fillable: true,
      default: 0,
      validation: { rule: schema.number().required().min(0) },
      factory: () => 0,
    },
  },
} as const)
