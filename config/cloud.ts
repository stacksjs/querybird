import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import type { CloudConfig } from '@stacksjs/types'
import { formerHosts, productionHost } from './address'

// Deployment identity on the shared Stacks Hetzner box: systemd units, rpx
// gateway fragment, and persistent SQLite data directory all use this slug.
const slug = 'querybird'
const domain = productionHost() || 'querybird.org'
const former = Object.fromEntries(
  formerHosts()
    .flatMap(host => [host, `www.${host}`])
    .map((host, index) => [
      `former${index}`,
      { domain: host, path: '/', redirect: { to: `https://${domain}`, preservePath: true } },
    ]),
)

// Loopback ports verified unused across all apps attached to the shared Stacks box.
const webPort = 3550
const apiPort = 3558

// Persistent SQLite state lives outside atomic release directories so deploys
// never overwrite or prune website accounts, licenses, or engine requests.
const data = `/var/lib/${slug}`

// Keep compiled desktop bundles, local desktop migrations, and machine-local
// caches/SQLite files out of website release tarballs.
const exclude = [
  'storage/app',
  'storage/framework/desktop',
  'storage/framework/stx',
  'storage/framework/debugbar',
  'database/desktop',
  '*.sqlite',
  '*.sqlite-shm',
  '*.sqlite-wal',
]

const runtime = {
  HOST: '127.0.0.1',
  APP_ENV: 'production',
  NODE_ENV: 'production',
  APP_NAME: 'QueryBird',
  APP_URL: `https://${domain}`,
  APP_DOMAIN: domain,
  STACKS_DEFAULT_ROUTES: 'auth,email,payments,licensing,social',
  DB_CONNECTION: 'sqlite',
  DB_DATABASE: `${data}/${slug}.sqlite`,
  DB_DATABASE_PATH: `${data}/${slug}.sqlite`,
  DB_SNAPSHOT_PATH: `${data}/db-snapshot`,
  STORAGE_DRIVER: 'local',
  STORAGE_ROOT: data,
  QUEUE_DRIVER: 'sync',
}

/**
 * QueryBird marketing site, docs, account portal, and license API.
 * Deployed as a tenant on the shared Stacks Hetzner box via `buddy deploy`
 * (see `.github/workflows/deploy.yml`).
 */
export const tsCloud: TsCloudConfig = {
  project: {
    name: slug,
    slug,
    region: 'us-east-1',
  },

  stateDir: 'storage/cloud',

  cloud: {
    provider: 'hetzner',
    attachTo: 'stacks',
  },

  mode: 'server',

  environments: {
    production: {
      type: 'production',
      deployBranch: 'main',
      region: 'us-east-1',
      variables: {
        APP_ENV: 'production',
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
      },
    },
  },

  infrastructure: {
    dns: {
      provider: 'porkbun',
      domain,
    },

    compute: {
      instances: 1,
      size: 'small',
      disk: {
        size: 20,
        type: 'ssd',
        encrypted: true,
      },
      webServer: 'rpx',
      proxy: {
        engine: 'rpx',
        onDemandTls: true,
      },
    },
  },

  sites: {
    // Start the API first so pages and webhooks can reach it immediately.
    api: {
      root: '.',
      start: 'bun --smol node_modules/@stacksjs/actions/dist/serve/api.js',
      port: apiPort,
      healthCheck: { path: '/api/health' },
      preStart: [
        'bun install --frozen-lockfile',
        `mkdir -p ${data}/db-snapshot ${data}/storage/app`,
        'bun node_modules/@stacksjs/buddy/dist/cli.js migrate --no-generate',
      ],
      exclude,
      env: {
        ...runtime,
        PORT: String(apiPort),
        PORT_API: String(apiPort),
      },
    },

    main: {
      root: '.',
      path: '/',
      domain,
      start: 'bun --smol node_modules/@stacksjs/buddy/dist/serve-entry.js',
      port: webPort,
      healthCheck: { path: '/api/health' },
      preStart: [
        'bun install --frozen-lockfile',
        `mkdir -p ${data}/db-snapshot ${data}/storage/app`,
        'bun node_modules/@stacksjs/buddy/dist/cli.js migrate --no-generate',
      ],
      exclude,
      env: {
        ...runtime,
        PORT: String(webPort),
        PORT_API: String(apiPort),
        API_URL: `http://127.0.0.1:${apiPort}`,
      },
    },

    www: {
      domain: `www.${domain}`,
      path: '/',
      redirect: { to: `https://${domain}`, preservePath: true },
    },

    ...former,
  },
}

const config: CloudConfig = {
  // Keep macOS signing and App Store Connect keys encrypted in .env.production
  // for release CI and coworkers while stripping them from the live web server.
  deployOnlyEnv: {
    keys: [
      'APPLE_APPLICATION_CERTIFICATE',
      'APPLE_CERTIFICATE_PASSWORD',
      'APP_STORE_CONNECT_API_KEY_ID',
      'APP_STORE_CONNECT_ISSUER_ID',
      'APP_STORE_CONNECT_PRIVATE_KEY',
    ],
  },
}

export default config
