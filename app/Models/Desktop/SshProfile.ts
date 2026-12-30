import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { SSH_AUTH_MODES } from '../../QueryBird/connection'

/**
 * Reusable SSH tunnel profile for reaching a database behind a bastion or
 * private server. Never stores a password or passphrase; `secretRef` points
 * at the OS keychain.
 */
export default defineModel({
  name: 'SshProfile',
  table: 'ssh_profiles',
  primaryKey: 'id',
  autoIncrement: true,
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
      validation: { rule: schema.string().required().min(1).max(120) },
      factory: faker => faker.internet.domainWord(),
    },
    host: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(255) },
      factory: () => '127.0.0.1',
    },
    port: {
      required: true,
      fillable: true,
      default: 22,
      validation: { rule: schema.number().min(1).max(65535).required() },
      factory: () => 22,
    },
    user: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().required().min(1).max(128) },
      factory: () => 'deploy',
    },
    auth: {
      required: true,
      fillable: true,
      default: 'agent',
      validation: { rule: schema.enum(SSH_AUTH_MODES).required() },
      factory: () => 'agent',
    },
    identityFile: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(1024).optional() },
    },
    jumpHost: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    hostKeyFingerprint: {
      required: false,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    secretRef: {
      required: false,
      hidden: true,
      validation: { rule: schema.string().max(255).optional() },
    },
  },
})
