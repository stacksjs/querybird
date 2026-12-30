import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export const MESSAGE_ROLES = ['user', 'assistant', 'system'] as const

/** One turn in an AI assistant thread. Never stores secrets or unmasked sensitive values. */
export default defineModel({
  name: 'AssistantMessage',
  table: 'assistant_messages',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'assistant_messages_thread_id_index', columns: ['assistant_thread_id'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['AssistantThread'],

  attributes: {
    role: {
      required: true,
      fillable: true,
      validation: { rule: schema.enum(MESSAGE_ROLES).required() },
      factory: () => 'user',
    },
    body: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required() },
      factory: () => 'Show recent orders',
    },
    toolCalls: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    inputTokens: {
      required: false,
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
    },
    outputTokens: {
      required: false,
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
    },
  },
})
