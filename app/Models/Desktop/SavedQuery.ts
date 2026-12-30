import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** A query worth keeping. Without a connection it is offered on every one of its engine. */
export default defineModel({
  name: 'SavedQuery',
  table: 'saved_queries',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'saved_queries_connection_id_index', columns: ['connection_id'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['QueryFolder', 'Connection'],

  attributes: {
    title: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(160) },
      factory: faker => faker.lorem.words(3),
    },
    body: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1) },
      factory: () => 'SELECT 1',
    },
    engine: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(20).optional() },
      factory: () => 'sqlite',
    },
    variables: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    favorite: {
      required: false,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
      factory: () => false,
    },
  },
} as const)
