import type { StacksModelStatic } from '@stacksjs/orm'
import type { StringValidatorType, TimestampValidatorType } from '@stacksjs/validation/runtime'
import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Deduplication log for verified Stripe payment and refund webhooks.
 */
const definition = {
  name: 'PaymentWebhookEvent',
  table: 'payment_webhook_events',
  primaryKey: 'id',
  autoIncrement: true,

  indexes: [
    {
      name: 'payment_webhook_events_provider_event_unique',
      columns: ['provider', 'event_id'],
      unique: true,
    },
  ],

  ownership: false,

  traits: {
    useTimestamps: true,
  },

  attributes: {
    provider: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.string().required().max(64) as StringValidatorType,
      },
    },
    eventId: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.string().required().max(512) as StringValidatorType,
      },
    },
    processedAt: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.timestamp().required() as TimestampValidatorType,
      },
    },
  },

  dashboard: { enabled: false },
} as const

const PaymentWebhookEventModel: StacksModelStatic<typeof definition> = defineModel(definition)

export default PaymentWebhookEventModel
