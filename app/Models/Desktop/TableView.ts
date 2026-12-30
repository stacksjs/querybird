import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** How someone likes to see a table: filters, sorting and columns. */
export default defineModel({
  name: 'TableView',
  table: 'table_views',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'table_views_connection_id_table_name_index', columns: ['connection_id', 'table_name'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Connection'],

  attributes: {
    schemaName: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
      factory: () => 'main',
    },
    tableName: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(255) },
      factory: faker => faker.database.column(),
    },
    name: {
      required: true,
      fillable: true,
      default: 'Default',
      validation: { rule: schema.string().required().min(1).max(120) },
      factory: () => 'Default',
    },
    filters: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    sorts: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    columns: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    isDefault: {
      required: false,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
      factory: () => true,
    },
  },
} as const)
