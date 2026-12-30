import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** What a database looked like when it was last read, so the sidebar and completion work before connecting. */
export default defineModel({
  name: 'CatalogSnapshot',
  table: 'catalog_snapshots',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'catalog_snapshots_connection_id_taken_at_index', columns: ['connection_id', 'taken_at'] },
    { name: 'catalog_snapshots_connection_id_index', columns: ['connection_id'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Connection'],

  attributes: {
    hash: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(64) },
      factory: faker => faker.string.hexadecimal({ length: 64, prefix: '' }),
    },
    payload: {
      required: true,
      fillable: true,
      validation: { rule: schema.json().required() },
      factory: () => JSON.stringify({ dialect: 'sqlite', version: '3', schema: 'main', schemas: ['main'], tables: [], routines: [] }),
    },
    takenAt: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(30) },
      factory: () => new Date().toISOString(),
    },
  },
} as const)
