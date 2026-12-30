import type { CellKind, ConnectionTarget, EngineConnection, ResultColumn, ResultSet, Session, Value } from './types'
import { createLibSQLSQL } from 'bun-query-builder'
import { scanStatements } from 'bun-query-builder/inspect'
import { reviewStatements } from '../sql/policy'
import { EngineFailure } from './errors'

const TURSO_UNSUPPORTED = /^\s*(?:VACUUM|ATTACH(?:\s+DATABASE)?|DETACH(?:\s+DATABASE)?)\b/i
const TURSO_ALLOWED_PRAGMA = /^\s*PRAGMA\s+(?:(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[a-z_]\w*)\s*\.\s*)?(?:table_list|table_info|table_xinfo|index_list|index_info|foreign_key_list|database_list|compile_options)\b/i
const IS_PRAGMA = /^\s*PRAGMA\b/i

/** Resolve a Turso/libSQL target to a Hrana endpoint URL (`libsql://`, `https://`, or `http://`). */
export function tursoEndpointOf(target: ConnectionTarget): string {
  const host = (target.host ?? '').trim()
  if (!host)
    throw new EngineFailure({ message: 'Enter a Turso or libSQL server address (for example my-db.turso.io or 127.0.0.1).', code: 'INCOMPLETE' })
  if (/^(?:libsql|https?):\/\//i.test(host))
    return host
  const scheme = target.tls === 'off' ? 'http' : 'https'
  const port = target.port ? `:${target.port}` : ''
  return `${scheme}://${host}${port}`
}

/** Reject statements that Turso/libSQL servers refuse over Hrana, explaining why clearly. */
export function assertTursoAllowed(sql: string, readonly: boolean): void {
  const statements = scanStatements(sql, 'sqlite')
  if (!statements.length) {
    if (TURSO_UNSUPPORTED.test(sql))
      throw new EngineFailure({ message: 'Turso/libSQL servers do not allow VACUUM or ATTACH over a remote connection.', code: 'TURSO_UNSUPPORTED' })
    if (IS_PRAGMA.test(sql) && (!TURSO_ALLOWED_PRAGMA.test(sql) || /=/.test(sql)))
      throw new EngineFailure({ message: 'Turso/libSQL only allows schema-inspection PRAGMAs remotely.', code: 'TURSO_UNSUPPORTED' })
    return
  }
  for (const stmt of statements) {
    const part = stmt.sql
    if (TURSO_UNSUPPORTED.test(part))
      throw new EngineFailure({ message: 'Turso/libSQL servers do not allow VACUUM or ATTACH over a remote connection.', code: 'TURSO_UNSUPPORTED' })
    if (IS_PRAGMA.test(part)) {
      if (!TURSO_ALLOWED_PRAGMA.test(part) || /=/.test(part))
        throw new EngineFailure({ message: 'Turso/libSQL only allows schema-inspection PRAGMAs remotely.', code: 'TURSO_UNSUPPORTED' })
      continue
    }
    if (readonly && reviewStatements([stmt], 'readonly').verdict === 'refuse')
      throw new EngineFailure({ message: 'This Turso connection is read-only, so writes are refused.', code: 'READ_ONLY' })
  }
}

function kindOf(value: unknown): CellKind {
  if (value instanceof Uint8Array)
    return 'binary'
  if (typeof value === 'number' || typeof value === 'bigint')
    return 'number'
  if (typeof value === 'boolean')
    return 'boolean'
  return 'text'
}

function encodeValue(value: unknown): Value {
  if (value === null || value === undefined)
    return null
  if (value instanceof Uint8Array)
    return value
  if (typeof value === 'object')
    return JSON.stringify(value)
  return String(value)
}

/** Opens a remote Turso / libSQL database using bun-query-builder's Hrana client. */
export async function openTurso(target: ConnectionTarget): Promise<EngineConnection> {
  const url = tursoEndpointOf(target)
  const sql = createLibSQLSQL({
    url,
    authToken: target.password || undefined,
    largeIntegers: 'string',
    timeoutMs: 15_000,
  })

  let version = 'libSQL'
  try {
    const res = await sql.unsafe('SELECT sqlite_version() AS version') as Array<{ version?: string }>
    if (res[0]?.version)
      version = `libSQL (SQLite ${res[0].version})`
  }
  catch (error) {
    await sql.close().catch(() => {})
    throw new EngineFailure({
      message: `Could not reach Turso/libSQL at ${url}: ${(error as Error).message}`,
      code: 'UNREACHABLE',
    })
  }

  const makeSession = (): Session => ({
    async query(text: string): Promise<ResultSet> {
      assertTursoAllowed(text, target.readonly)
      const rows = await sql.unsafe(text) as Array<Record<string, unknown>> & { count?: number | null, columns?: string[] }
      if (!Array.isArray(rows) || rows.length === 0) {
        const affected = typeof rows?.count === 'number' ? rows.count : 0
        const emptyCols: ResultColumn[] = Array.isArray(rows?.columns)
          ? rows.columns.map(name => ({ name, type: 'text', kind: 'text' }))
          : []
        return { columns: emptyCols, rows: [], affected: emptyCols.length ? null : affected }
      }
      const first = rows[0]!
      const colNames = Array.isArray(rows.columns) && rows.columns.length ? rows.columns : Object.keys(first)
      const sampleCap = Math.min(rows.length, 100)
      const columns: ResultColumn[] = colNames.map((name) => {
        let sample: unknown
        for (let r = 0; r < sampleCap; r++) {
          const v = rows[r]![name]
          if (v !== null && v !== undefined) {
            sample = v
            break
          }
        }
        const kind = kindOf(sample)
        return { name, type: kind, kind }
      })
      const data: Value[][] = rows.map(row => colNames.map(name => encodeValue(row[name])))
      return { columns, rows: data, affected: null }
    },
    async *parts(text: string) {
      yield await this.query(text)
    },
    async objects(text: string, params?: unknown[]) {
      assertTursoAllowed(text, false)
      const rows = (params && params.length
        ? await sql.unsafe(text, params as string[])
        : await sql.unsafe(text)) as Record<string, unknown>[]
      return Array.isArray(rows) ? rows : []
    },
    async cancel() { /* Hrana requests are short HTTP pipeline calls */ },
    async close() { /* pooled on the engine connection */ },
  })

  return {
    dialect: 'sqlite',
    version,
    encrypted: url.startsWith('https://') || url.startsWith('libsql://'),
    async session() {
      return makeSession()
    },
    async close() {
      await sql.close().catch(() => {})
    },
  }
}
