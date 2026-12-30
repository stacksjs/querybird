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
})
