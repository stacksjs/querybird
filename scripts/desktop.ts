import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'

/**
 * Runs a buddy command against the desktop app's database instead of the
 * site's: its own models, migrations, snapshot and file.
 *
 *   bun scripts/desktop.ts generate:migrations
 *   bun scripts/desktop.ts migrate
 *   bun scripts/desktop.ts dev:desktop
 *   bun scripts/desktop.ts build:desktop
 */
const root = resolve(import.meta.dir, '..')
const folder = resolve(root, 'database/desktop')
mkdirSync(folder, { recursive: true })

const child = Bun.spawn(['bun', resolve(root, 'node_modules/@stacksjs/buddy/dist/cli.js'), ...process.argv.slice(2)], {
  cwd: root,
  env: {
    ...process.env,
    QUERYBIRD_SCHEMA: 'desktop',
    DB_CONNECTION: 'sqlite',
    DB_DATABASE_PATH: resolve(root, 'database/querybird-desktop.sqlite'),
    DB_MIGRATIONS_PATH: folder,
    DB_SCHEMA_PATH: resolve(folder, 'schema'),
    DB_SNAPSHOT_PATH: resolve(folder, 'snapshot'),
  },
  stdio: ['inherit', 'inherit', 'inherit'],
})
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal))
process.exit(await child.exited)
