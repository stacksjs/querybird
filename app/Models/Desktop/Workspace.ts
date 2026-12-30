import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** One connection as it was left: its tabs, sidebar and panes. */
export default defineModel({
  name: 'Workspace',
  table: 'workspaces',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'workspaces_connection_id_index', columns: ['connection_id'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Connection'],
  hasMany: ['WorkspaceTab'],

  attributes: {
    name: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(120).optional() },
    },
    layout: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    lastActiveAt: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(30).optional() },
    },
  },
} as const)
