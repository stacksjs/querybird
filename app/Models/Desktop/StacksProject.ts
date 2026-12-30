import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * A discovered or opened Stacks project on this computer. `capabilities`
 * records which buddy commands and snapshot features the project supports so
 * older Stacks apps degrade cleanly.
 */
export default defineModel({
  name: 'StacksProject',
  table: 'stacks_projects',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  hasMany: ['Connection'],

  attributes: {
    path: {
      required: true,
      unique: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(1024) },
      factory: faker => `/tmp/${faker.word.noun()}`,
    },
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(120) },
      factory: faker => faker.commerce.productName(),
    },
    registryId: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(128).optional() },
    },
    stacksVersion: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    capabilities: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    lastSeenAt: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
  },
})
