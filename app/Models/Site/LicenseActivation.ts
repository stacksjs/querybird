import type { StacksModelStatic } from '@stacksjs/orm'
import type { NumberValidatorType, StringValidatorType, TimestampValidatorType } from '@stacksjs/validation/runtime'
import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Activated device slots for a QueryBird license key.
 */
const definition = {
  name: 'LicenseActivation',
  table: 'license_activations',
  primaryKey: 'id',
  autoIncrement: true,

  indexes: [
    {
      name: 'license_activations_license_device_unique',
      columns: ['license_key_id', 'device_hash'],
      unique: true,
    },
  ],

  ownership: false,

  belongsTo: ['LicenseKey'],

  traits: {
    useTimestamps: true,
  },

  attributes: {
    deviceHash: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.string().required().max(64) as StringValidatorType,
      },
    },
    deviceName: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.string().max(255) as StringValidatorType,
      },
    },
    platform: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.string().max(32) as StringValidatorType,
      },
    },
    appVersion: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.string().max(64) as StringValidatorType,
      },
    },
    licenseSeatId: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.number() as NumberValidatorType,
      },
    },
    firstSeenAt: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.timestamp().required() as TimestampValidatorType,
      },
    },
    lastSeenAt: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.timestamp().required() as TimestampValidatorType,
      },
    },
    releasedAt: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.timestamp() as TimestampValidatorType,
      },
    },
  },

  dashboard: { enabled: false },
} as const

const LicenseActivationModel: StacksModelStatic<typeof definition> = defineModel(definition)

export default LicenseActivationModel
