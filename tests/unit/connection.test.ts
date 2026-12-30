import { describe, expect, test } from 'bun:test'
import { environmentOf, ENVIRONMENTS, startingAccessMode } from '../../app/QueryBird/connection'

describe('a new connection', () => {
  test('starts read-only when it is production, and asks before writing otherwise', () => {
    expect(ENVIRONMENTS.map(name => [name, startingAccessMode(name)])).toEqual([
      ['local', 'confirm'],
      ['staging', 'confirm'],
      ['production', 'readonly'],
      ['unknown', 'confirm'],
    ])
  })

  test('an environment nobody recognises is unknown, not local', () => {
    expect([environmentOf('production'), environmentOf('prod'), environmentOf(undefined)]).toEqual(['production', 'unknown', 'unknown'])
  })
})
