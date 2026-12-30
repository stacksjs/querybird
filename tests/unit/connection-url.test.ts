import { describe, expect, test } from 'bun:test'
import { guessEnvironment, parseConnectionUrl } from '../../app/QueryBird/connection-url'

describe('a pasted database address', () => {
  test('fills in every field it names', () => {
    expect(parseConnectionUrl('postgresql://ada:p%40ss%2Fword@db.example.com:6543/shop?sslmode=verify-full')).toEqual({
      engine: 'postgres', name: 'shop', host: 'db.example.com', port: 6543, username: 'ada', password: 'p@ss/word', database: 'shop', tlsMode: 'verify', environment: 'unknown',
    })
    expect(parseConnectionUrl(' "mysql://root@localhost/app" ')).toEqual({ engine: 'mysql', name: 'app', host: 'localhost', username: 'root', database: 'app', environment: 'local' })
    expect(parseConnectionUrl('mariadb://[::1]:80')).toMatchObject({ engine: 'mariadb', host: '::1', port: 80, name: '::1' })
    expect(parseConnectionUrl('mysql://u:50%off@h/d')).toMatchObject({ password: '50%off' })
  })

  test('files, however they are written', () => {
    for (const [text, filePath] of [['sqlite:///Users/ada/shop.db', '/Users/ada/shop.db'], ['sqlite:/tmp/a%20b.sqlite?mode=ro', '/tmp/a b.sqlite'], ['/tmp/x.sqlite3', '/tmp/x.sqlite3'], ['sqlite://data/app.db', 'data/app.db']] as const)
      expect(parseConnectionUrl(text)).toMatchObject({ engine: 'sqlite', filePath })
  })

  test('anything else is not one', () => {
    for (const text of ['', 'hello', 'https://example.com', 'mongodb://localhost/x', 'postgres://', 'postgres://a:b:c:d@/x'])
      expect([text, parseConnectionUrl(text)]).toEqual([text, null])
  })

  test('production is recognised from a name, and only this computer is local', () => {
    expect(['localhost', '127.0.0.1', 'shop.test', 'prod-db.example.com', 'db.example.com', 'staging.example.com'].map(host => guessEnvironment(host)))
      .toEqual(['local', 'local', 'local', 'production', 'unknown', 'staging'])
    expect([guessEnvironment('localhost', 'shop_production'), guessEnvironment('db.example.com', 'products')]).toEqual(['production', 'unknown'])
  })

  test('reads DATABASE_URL assignments and multi-line .env blocks', () => {
    expect(parseConnectionUrl('DATABASE_URL="postgres://ada:secret@db.shop.test:5432/shop"')).toMatchObject({
      engine: 'postgres', host: 'db.shop.test', port: 5432, username: 'ada', password: 'secret', database: 'shop', environment: 'local',
    })
    expect(parseConnectionUrl('# local config\nDB_CONNECTION=mysql\nDB_HOST=prod.shop.io\nDB_PORT=3306\nDB_DATABASE=shop\nDB_USERNAME=root\nDB_PASSWORD="s3cr3t"\n')).toEqual({
      engine: 'mysql', name: 'shop', host: 'prod.shop.io', port: 3306, username: 'root', password: 's3cr3t', database: 'shop', environment: 'production',
    })
    expect(parseConnectionUrl('DB_CONNECTION=sqlite\nDB_DATABASE_PATH=/tmp/shop.sqlite\n')).toEqual({
      engine: 'sqlite', name: 'shop.sqlite', filePath: '/tmp/shop.sqlite', environment: 'local',
    })
  })
})
