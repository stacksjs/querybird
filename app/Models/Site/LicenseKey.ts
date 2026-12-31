import type { StacksModelStatic } from '@stacksjs/orm'
import type { InferredEnumValidator, NumberValidatorType, StringValidatorType, TimestampValidatorType } from '@stacksjs/validation/runtime'
import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Software license keys issued for QueryBird Pro and Lifetime purchases.
 * Managed exclusively by `@stacksjs/commerce` licensing services and the
 * verified Stripe payment webhook — no direct `useApi` writes are exposed.
 */
const definition = {
  name: 'LicenseKey',
  table: 'license_keys',
  primaryKey: 'id',
  autoIncrement: true,

  ownership: false,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  hasMany: ['LicenseActivation', 'LicenseSeat'],

  attributes: {
    key: {
      unique: true,
      required: true,
      fillable: true,
      validation: {
        rule: schema.string().matches(/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){4}$/).required() as StringValidatorType,
        message: {
          matches: 'License key must be in the format XXXX-XXXX-XXXX-XXXX-XXXX',
        },
      },
    },

    template: {
      default: 'Standard License',
      fillable: true,
      validation: {
        rule: schema.enum(['Standard License', 'Premium License', 'Enterprise License']).required() as InferredEnumValidator<'Standard License' | 'Premium License' | 'Enterprise License'>,
      },
    },

    expiryDate: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.timestamp() as TimestampValidatorType,
      },
    },

    status: {
      default: 'unassigned',
      fillable: true,
      validation: {
        rule: schema.enum(['active', 'inactive', 'unassigned', 'revoked', 'refunded']) as InferredEnumValidator<'active' | 'inactive' | 'unassigned' | 'revoked' | 'refunded'>,
      },
    },

    tier: {
      default: 'standard',
      fillable: true,
      validation: {
        rule: schema.enum(['standard', 'lifetime', 'team']) as InferredEnumValidator<'standard' | 'lifetime' | 'team'>,
      },
    },

    updatesUntil: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.timestamp() as TimestampValidatorType,
      },
    },

    maxDevices: {
      default: 2,
      fillable: true,
      validation: {
        rule: schema.number().min(1) as NumberValidatorType,
      },
    },

    seats: {
      default: 1,
      fillable: true,
      validation: {
        rule: schema.number().min(1) as NumberValidatorType,
      },
    },

    email: {
      fillable: true,
      nullable: true,
      personal: true,
      validation: {
        rule: schema.string().max(254) as StringValidatorType,
      },
    },

    purchaseReference: {
      fillable: true,
      nullable: true,
      unique: true,
      validation: {
        rule: schema.string().max(255) as StringValidatorType,
      },
    },

    paymentReference: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.string().max(255) as StringValidatorType,
      },
    },

    provider: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.string().max(64) as StringValidatorType,
      },
    },

    /** Minor units (cents). */
    amountPaid: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.number().min(0) as NumberValidatorType,
      },
    },

    /** Minor units (cents). */
    amountRefunded: {
      default: 0,
      fillable: true,
      validation: {
        rule: schema.number().min(0) as NumberValidatorType,
      },
    },

    currency: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.string().max(3) as StringValidatorType,
      },
    },

    customerId: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.number() as NumberValidatorType,
      },
    },

    productId: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.number() as NumberValidatorType,
      },
    },

    orderId: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.number() as NumberValidatorType,
      },
    },

    teamId: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.number() as NumberValidatorType,
      },
    },

    revokedAt: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.timestamp() as TimestampValidatorType,
      },
    },
  },

  dashboard: { enabled: false },
} as const

const LicenseKeyModel: StacksModelStatic<typeof definition> = defineModel(definition)

export default LicenseKeyModel
