import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ACCESS_MODES, AI_ACCESS, CONNECTION_SOURCES, ENGINES, ENVIRONMENTS, MCP_ACCESS, TLS_MODES } from '../../QueryBird/connection'

/**
 * A database someone can open. It never holds a password: `secretRef` names
 * an entry in the operating system's keychain.
 */
export default defineModel({
  name: 'Connection',
  table: 'connections',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['ConnectionGroup', 'SshProfile', 'StacksProject'],
  hasMany: ['AssistantThread', 'CatalogSnapshot', 'Workspace', 'TableView', 'SavedQuery', 'QueryRun', 'ChangeSet', 'Transfer'],

  attributes: {
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(120) },
      factory: faker => faker.commerce.productName(),
    },
    engine: {
      required: true,
      fillable: true,
      validation: { rule: schema.enum(ENGINES).required() },
      factory: () => 'sqlite',
    },
    source: {
      required: true,
      fillable: true,
      default: 'manual',
      validation: { rule: schema.enum(CONNECTION_SOURCES).required() },
      factory: () => 'manual',
    },
    host: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    port: {
      required: false,
      fillable: true,
      validation: { rule: schema.number().min(1).max(65535).optional() },
    },
    username: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(128).optional() },
    },
    database: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    filePath: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(1024).optional() },
      factory: () => ':memory:',
    },
    options: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    tlsMode: {
      required: true,
      fillable: true,
      default: 'prefer',
      validation: { rule: schema.enum(TLS_MODES).required() },
      factory: () => 'prefer',
    },
    secretRef: {
      required: false,
      hidden: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    environment: {
      required: true,
      fillable: true,
      default: 'unknown',
      validation: { rule: schema.enum(ENVIRONMENTS).required() },
      factory: () => 'local',
    },
    accessMode: {
      required: true,
      fillable: true,
      default: 'confirm',
      validation: { rule: schema.enum(ACCESS_MODES).required() },
      factory: () => 'confirm',
    },
    aiAccess: {
      required: true,
      fillable: true,
      default: 'schema',
      validation: { rule: schema.enum(AI_ACCESS).required() },
      factory: () => 'schema',
    },
    mcpAccess: {
      required: true,
      fillable: true,
      default: 'off',
      validation: { rule: schema.enum(MCP_ACCESS).required() },
      factory: () => 'off',
    },
    color: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(20).optional() },
    },
    position: {
      required: true,
      fillable: true,
      default: 0,
      validation: { rule: schema.number().required().min(0) },
      factory: () => 0,
    },
    lastOpenedAt: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(30).optional() },
    },
  },
} as const)
