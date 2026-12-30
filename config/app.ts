import type { AppConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import { COMPETITORS } from '../resources/data/competitors'
import { ENGINE_CARDS } from '../resources/data/engines'
import { FEATURES } from '../resources/data/features'
import { USE_CASES } from '../resources/data/useCases'

/**
 * **Application Configuration**
 */
export default {
  name: env.APP_NAME ?? 'QueryBird',
  description: 'A database app for Mac, Windows and Linux that understands your Stacks models.',
  env: env.APP_ENV ?? 'local',
  url: env.APP_URL ?? 'querybird.localhost',
  redirectUrls: [],
  debug: env.DEBUG ?? false,
  key: env.APP_KEY,

  maintenanceMode: env.APP_MAINTENANCE ?? false,
  comingSoonMode: env.APP_COMING_SOON ?? false,
  comingSoonSecret: env.APP_COMING_SOON_SECRET ?? '',
  docMode: false,

  timezone: 'UTC',
  locale: 'en',
  fallbackLocale: 'en',
  cipher: 'aes-256-cbc',

  seo: {
    sitemap: {
      include: [
        ...FEATURES.map(f => `/features/${f.slug}`),
        ...ENGINE_CARDS.map(e => `/engines/${e.slug}`),
        ...USE_CASES.map(u => `/use-cases/${u.slug}`),
        ...COMPETITORS.map(c => `/compare/${c.slug}`),
      ],
      exclude: [],
    },
    robots: {
      disallow: [],
    },
  },
} satisfies AppConfig
