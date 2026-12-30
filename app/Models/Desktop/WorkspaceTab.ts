import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { TAB_KINDS } from '../../QueryBird/workspace'

/** An open tab. A query's unsaved text is in `draft`, so it survives a crash. */
export default defineModel({
  name: 'WorkspaceTab',
  table: 'workspace_tabs',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  indexes: [
    { name: 'workspace_tabs_workspace_id_position_index', columns: ['workspace_id', 'position'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Workspace'],
  hasMany: ['ChangeSet'],

  attributes: {
    kind: {
      required: true,
      fillable: true,
      default: 'table',
      validation: { rule: schema.enum(TAB_KINDS).required() },
      factory: () => 'table',
    },
    title: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(255) },
      factory: faker => faker.database.column(),
    },
    target: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    draft: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
    viewState: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    pinned: {
      required: false,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
      factory: () => false,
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
