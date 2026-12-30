import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export const AI_PROVIDERS = ['anthropic', 'openai', 'ollama', 'local'] as const

/** One conversation with the AI assistant, scoped to a connection. */
export default defineModel({
  name: 'AssistantThread',
  table: 'assistant_threads',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'assistant_threads_connection_id_index', columns: ['connection_id'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Connection'],
  hasMany: ['AssistantMessage'],

  attributes: {
    title: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(200) },
      factory: () => 'Schema question',
    },
    provider: {
      required: true,
      fillable: true,
      default: 'local',
      validation: { rule: schema.enum(AI_PROVIDERS).required() },
      factory: () => 'local',
    },
    model: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(120).optional() },
    },
  },
})
