import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { RUN_SOURCES, RUN_STATUSES } from '../../QueryBird/workspace'

/** One statement that ran, for the history. Results are never kept. */
export default defineModel({
  name: 'QueryRun',
  table: 'query_runs',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'query_runs_connection_id_started_at_index', columns: ['connection_id', 'started_at'] },
    { name: 'query_runs_connection_id_index', columns: ['connection_id'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Connection', 'McpToken'],

  attributes: {
    body: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1) },
      factory: () => 'SELECT 1',
    },
    status: {
      required: true,
      fillable: true,
      default: 'running',
      validation: { rule: schema.enum(RUN_STATUSES).required() },
      factory: () => 'ok',
    },
    source: {
      required: true,
      fillable: true,
      default: 'editor',
      validation: { rule: schema.enum(RUN_SOURCES).required() },
      factory: () => 'editor',
    },
    durationMs: {
      required: false,
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
      factory: faker => faker.number.int({ min: 1, max: 900 }),
    },
    rowCount: {
      required: false,
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
      factory: faker => faker.number.int({ min: 0, max: 300 }),
    },
    affectedRows: {
      required: false,
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
    },
    errorCode: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    errorMessage: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(4000).optional() },
    },
    startedAt: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(30) },
      factory: () => new Date().toISOString(),
    },
  },
} as const)
