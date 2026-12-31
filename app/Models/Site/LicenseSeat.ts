import type { StacksModelStatic } from '@stacksjs/orm'
import type { NumberValidatorType, StringValidatorType, TimestampValidatorType } from '@stacksjs/validation/runtime'
import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Seat assignments for multi-seat QueryBird licenses.
 */
const definition = {
  name: 'LicenseSeat',
  table: 'license_seats',
  primaryKey: 'id',
  autoIncrement: true,

  indexes: [
    {
      name: 'license_seats_license_user_unique',
      columns: ['license_key_id', 'user_id'],
      unique: true,
    },
  ],

  ownership: false,

  belongsTo: ['LicenseKey', 'User'],

  traits: {
    useTimestamps: true,
  },

  attributes: {
    teamMemberId: {
      fillable: true,
      nullable: true,
      validation: {
        rule: schema.number() as NumberValidatorType,
      },
    },
    email: {
      required: true,
      fillable: true,
      personal: true,
      validation: {
        rule: schema.string().required().max(254) as StringValidatorType,
      },
    },
    assignedAt: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.timestamp().required() as TimestampValidatorType,
      },
    },
  },

  dashboard: { enabled: false },
} as const

const LicenseSeatModel: StacksModelStatic<typeof definition> = defineModel(definition)

export default LicenseSeatModel
