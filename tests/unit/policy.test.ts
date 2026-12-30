import { describe, expect, test } from 'bun:test'
import { reviewScript } from '../../app/QueryBird/sql/policy'

const verdict = (sql: string, mode: 'readonly' | 'confirm' | 'full', dialect: 'postgres' | 'mysql' | 'sqlite' = 'postgres'): string => reviewScript(sql, dialect, mode).verdict

describe('what a script may do on a connection', () => {
  test('reading runs everywhere', () => {
    for (const mode of ['readonly', 'confirm', 'full'] as const)
      expect(verdict('SELECT 1; EXPLAIN SELECT 2', mode)).toBe('run')
  })

  test('read-only refuses every way of writing', () => {
    for (const sql of ['DELETE FROM t', 'SELECT 1; DROP TABLE t', 'WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x', 'SELECT * FROM t FOR UPDATE', 'SELECT * INTO copy FROM t', 'EXPLAIN ANALYZE DELETE FROM t', 'DO $$ BEGIN DELETE FROM t; END $$', 'FROBNICATE t'])
      expect([sql, verdict(sql, 'readonly')]).toEqual([sql, 'refuse'])
  })

  test('read-only cannot be switched off from inside', () => {
    for (const sql of ['SET default_transaction_read_only = off', 'BEGIN READ WRITE', 'SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE', 'SET ROLE admin', 'RESET default_transaction_read_only'])
      expect([sql, verdict(sql, 'readonly')]).toEqual([sql, 'refuse'])
    expect(verdict('SET SESSION TRANSACTION READ WRITE', 'readonly', 'mysql')).toBe('refuse')
    expect(verdict('PRAGMA query_only = OFF', 'readonly', 'sqlite')).toBe('refuse')
    expect(verdict('SET search_path = shop; BEGIN; SELECT 1; COMMIT', 'readonly')).toBe('run')
  })

  test('asks before a write, naming each one', () => {
    expect(reviewScript('SELECT 1; UPDATE t SET a = 1 WHERE id = 2; TRUNCATE t', 'postgres', 'confirm')).toEqual({
      verdict: 'ask',
      writes: [{ sql: 'UPDATE t SET a = 1 WHERE id = 2', everyRow: false }, { sql: 'TRUNCATE t', everyRow: true }],
    })
  })

  test('full access still asks before changing every row', () => {
    expect(verdict('UPDATE t SET a = 1 WHERE id = 2', 'full')).toBe('run')
    expect(verdict('UPDATE t SET a = 1', 'full')).toBe('ask')
    expect(verdict('DELETE FROM t', 'full')).toBe('ask')
  })
})
