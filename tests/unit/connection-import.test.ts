import { describe, expect, test } from 'bun:test'
import { parseMyCnf, parsePgpass, parseSshConfig, parseTablePlusEntries } from '../../app/QueryBird/connection-import'

describe('external connection importers (password-free by design)', () => {
  test('parsePgpass extracts host, port, database, username and discards every password', () => {
    const items = parsePgpass([
      '# comment line',
      'db.internal.example:5432:billing:ada:super-secret-pg-pass',
      'localhost:*:dev_app:postgres:local\\:secret',
      '*:*:*:postgres:ignored-wildcard-host',
    ].join('\n'))

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'pgpass',
      engine: 'postgres',
      host: 'db.internal.example',
      port: 5432,
      database: 'billing',
      username: 'ada',
      environment: 'unknown',
    })
    expect(items[1]).toMatchObject({
      engine: 'postgres',
      host: 'localhost',
      port: 5432,
      database: 'dev_app',
      username: 'postgres',
      environment: 'local',
    })
    const serialized = JSON.stringify(items)
    expect(serialized).not.toContain('super-secret-pg-pass')
    expect(serialized).not.toContain('local:secret')
  })

  test('parseMyCnf reads client/mysql sections and ignores password keys', () => {
    const items = parseMyCnf(`
      [client]
      host = 127.0.0.1
      port = 3307
      user = root
      password = top-secret-mysql-pass
      database = shop_dev

      [mysqldump]
      host = analytics.example.com
      user = readonly
      passwd = another-secret
    `)

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'mycnf',
      engine: 'mysql',
      host: '127.0.0.1',
      port: 3307,
      username: 'root',
      database: 'shop_dev',
      environment: 'local',
    })
    expect(items[1]).toMatchObject({
      host: 'analytics.example.com',
      port: 3306,
      username: 'readonly',
      environment: 'unknown',
    })
    const serialized = JSON.stringify(items)
    expect(serialized).not.toContain('top-secret-mysql-pass')
    expect(serialized).not.toContain('another-secret')
  })

  test('parseSshConfig parses named Host blocks and skips wildcards', () => {
    const profiles = parseSshConfig(`
      Host *
        ServerAliveInterval 60

      Host prod-bastion
        HostName 10.0.0.5
        User deploy
        Port 2222
        IdentityFile ~/.ssh/id_ed25519
        ProxyJump jump.example.com

      Host staging-db
        HostName staging.internal
        User ubuntu
    `, '/Users/chris')

    expect(profiles).toHaveLength(2)
    expect(profiles[0]).toMatchObject({
      name: 'prod-bastion',
      host: '10.0.0.5',
      port: 2222,
      user: 'deploy',
      auth: 'key',
      identityFile: '/Users/chris/.ssh/id_ed25519',
      jumpHost: 'jump.example.com',
    })
    expect(profiles[1]).toMatchObject({
      name: 'staging-db',
      host: 'staging.internal',
      port: 22,
      user: 'ubuntu',
      auth: 'agent',
    })
  })

  test('parseTablePlusEntries maps drivers and environments without reading secrets', () => {
    const items = parseTablePlusEntries([
      {
        ConnectionName: 'Prod Billing',
        Driver: 'PostgreSQL',
        DatabaseHost: 'pg.prod.example',
        DatabasePort: '5432',
        DatabaseUser: 'billing',
        DatabaseName: 'billing_prod',
        DatabasePassword: 'never-import-this-password',
        Enviroment: 'production',
      },
      {
        ConnectionName: 'Local App SQLite',
        Driver: 'SQLite',
        DatabasePath: '/Users/chris/app.sqlite',
        Enviroment: 'local',
      },
    ])

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'tableplus',
      name: 'Prod Billing',
      engine: 'postgres',
      host: 'pg.prod.example',
      port: 5432,
      username: 'billing',
      database: 'billing_prod',
      environment: 'production',
    })
    expect(items[1]).toMatchObject({
      source: 'tableplus',
      name: 'Local App SQLite',
      engine: 'sqlite',
      filePath: '/Users/chris/app.sqlite',
      environment: 'local',
    })
    expect(JSON.stringify(items)).not.toContain('never-import-this-password')
  })
})
