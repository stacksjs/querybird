import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** A folder of connections in the sidebar. */
export default defineModel({
  name: 'ConnectionGroup',
  table: 'connection_groups',
  primaryKey: 'id',
  autoIncrement: true,
  // One person owns the whole file, so there is nobody to scope rows to.
  ownership: false,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  hasMany: ['Connection'],

  attributes: {
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(80) },
      factory: faker => faker.commerce.department(),
    },
    color: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(20).optional() },
      factory: () => 'blue',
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
