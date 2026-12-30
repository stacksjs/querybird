import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { TRANSFER_KINDS, TRANSFER_STATUSES } from '../../QueryBird/workspace'

/** An import, export, backup or restore job and its progress. */
export default defineModel({
  name: 'Transfer',
  table: 'transfers',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'transfers_connection_id_status_index', columns: ['connection_id', 'status'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Connection'],

  attributes: {
    kind: {
      required: true,
      fillable: true,
      validation: { rule: schema.enum(TRANSFER_KINDS).required() },
      factory: () => 'import',
    },
    format: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(30) },
      factory: () => 'csv',
    },
    path: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(1024) },
      factory: () => '/tmp/data.csv',
    },
    options: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    status: {
      required: true,
      fillable: true,
      default: 'pending',
      validation: { rule: schema.enum(TRANSFER_STATUSES).required() },
      factory: () => 'pending',
    },
    progress: {
      required: true,
      fillable: true,
      default: 0,
      validation: { rule: schema.number().required().min(0).max(100) },
      factory: () => 0,
    },
    rowsDone: {
      required: true,
      fillable: true,
      default: 0,
      validation: { rule: schema.number().required().min(0) },
      factory: () => 0,
    },
    rowsFailed: {
      required: true,
      fillable: true,
      default: 0,
      validation: { rule: schema.number().required().min(0) },
      factory: () => 0,
    },
    errorMessage: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
  },
} as const)
