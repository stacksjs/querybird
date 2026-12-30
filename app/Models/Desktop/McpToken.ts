import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export const MCP_PERMISSIONS = ['read', 'write'] as const

/**
 * Bearer token authorizing an external AI tool to call QueryBird's local `/mcp`
 * endpoint. Stores ONLY the SHA-256 hash of the token (never plaintext).
 */
export default defineModel({
  name: 'McpToken',
  table: 'mcp_tokens',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: false,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  hasMany: ['QueryRun'],

  attributes: {
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(120) },
      factory: () => 'Local agent',
    },
    tokenHash: {
      required: true,
      unique: true,
      hidden: true,
      fillable: true,
      validation: { rule: schema.string().required().min(32).max(128) },
      factory: () => '0'.repeat(64),
    },
    permission: {
      required: true,
      fillable: true,
      default: 'read',
      validation: { rule: schema.enum(MCP_PERMISSIONS).required() },
      factory: () => 'read',
    },
    connectionIds: {
      required: false,
      fillable: true,
      validation: { rule: schema.json().optional() },
    },
    lastUsedAt: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
    revokedAt: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
  },
})
