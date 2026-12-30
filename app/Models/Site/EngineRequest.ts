import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * A visitor request for the next database engine QueryBird should support.
 * Lives exclusively in the website (`site`) database, never in `querybird.sqlite`.
 */
export default defineModel({
  name: 'EngineRequest',
  table: 'engine_requests',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'engine_requests_email_engine_unique', columns: ['email', 'engine'], unique: true },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  attributes: {
    engine: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(2).max(64) },
      factory: () => 'clickhouse',
    },
    email: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().email().required().max(255) },
      factory: faker => faker.internet.email(),
    },
    note: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(1000).optional() },
    },
  },
})
