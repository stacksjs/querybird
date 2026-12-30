import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** A folder of saved queries. */
export default defineModel({
  name: 'QueryFolder',
  table: 'query_folders',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  hasMany: ['SavedQuery'],

  attributes: {
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(80) },
      factory: faker => faker.commerce.department(),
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
