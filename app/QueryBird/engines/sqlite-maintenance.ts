import { Database } from 'bun:sqlite'
import { existsSync, statSync } from 'node:fs'
import { EngineFailure } from './errors'

export type SqliteMaintenanceOp = 'status' | 'integrity' | 'analyze' | 'checkpoint' | 'vacuum'

export interface SqliteMaintenanceStatus {
  op: SqliteMaintenanceOp
  fileBytes: number
  walBytes: number
  shmBytes: number
  journalMode: string
  pageSize: number
  pageCount: number
  freelistCount: number
  wastedBytes: number
  sqliteVersion: string
  integrity: string | null
  checkpoint: { busy: number, log: number, checkpointed: number } | null
  ms: number
}

function fileSize(path: string): number {
  try {
    return existsSync(path) ? statSync(path).size : 0
  }
  catch {
    return 0
  }
}

/**
 * Inspects or runs safe maintenance operations on a local SQLite database file.
 * Mutating operations (`analyze`, `checkpoint`, `vacuum`) are always refused on read-only connections.
 */
export function runSqliteMaintenance(
  filePath: string,
  op: SqliteMaintenanceOp = 'status',
  readonly = false,
): SqliteMaintenanceStatus {
  if (!filePath || filePath === ':memory:')
    throw new EngineFailure({ message: 'SQLite maintenance is only available for file-backed databases.', code: 'SQLITE_MEMORY' })
  if (!existsSync(filePath))
    throw new EngineFailure({ message: `SQLite file not found: ${filePath}`, code: 'BAD_PATH' })

  const mutating = op === 'analyze' || op === 'checkpoint' || op === 'vacuum'
  if (mutating && readonly)
    throw new EngineFailure({ message: 'This SQLite connection is read-only. Unlock it in the toolbar to run maintenance operations.', code: 'READONLY' })

  const started = performance.now()
  let integrity: string | null = null
  let checkpoint: SqliteMaintenanceStatus['checkpoint'] = null
  let journalMode = ''
  let pageSize = 0
  let pageCount = 0
  let freelistCount = 0
  let sqliteVersion = ''

  const db = new Database(filePath, { readonly: !mutating })
  try {
    if (mutating)
      db.run('PRAGMA busy_timeout = 5000')
    if (op === 'analyze') {
      db.run('ANALYZE')
    }
    else if (op === 'checkpoint') {
      const row = db.query('PRAGMA wal_checkpoint(TRUNCATE)').get() as Record<string, unknown> | null
      if (row) {
        const vals = Object.values(row)
        checkpoint = {
          busy: Number(vals[0] ?? 0),
          log: Number(vals[1] ?? 0),
          checkpointed: Number(vals[2] ?? 0),
        }
      }
    }
    else if (op === 'vacuum') {
      db.run('VACUUM')
    }
    else if (op === 'integrity') {
      const rows = db.query('PRAGMA integrity_check(10)').all() as Array<Record<string, unknown>>
      integrity = rows.map(r => String(Object.values(r)[0] ?? '')).filter(Boolean).join('; ') || 'ok'
    }

    const jm = db.query('PRAGMA journal_mode').get() as Record<string, unknown> | null
    journalMode = String(jm ? Object.values(jm)[0] ?? '' : '')
    const ps = db.query('PRAGMA page_size').get() as Record<string, unknown> | null
    pageSize = Number(ps ? Object.values(ps)[0] ?? 0 : 0)
    const pc = db.query('PRAGMA page_count').get() as Record<string, unknown> | null
    pageCount = Number(pc ? Object.values(pc)[0] ?? 0 : 0)
    const fc = db.query('PRAGMA freelist_count').get() as Record<string, unknown> | null
    freelistCount = Number(fc ? Object.values(fc)[0] ?? 0 : 0)
    const ver = db.query('SELECT sqlite_version() AS v').get() as { v?: string } | null
    sqliteVersion = String(ver?.v ?? '')
  }
  finally {
    db.close()
  }

  return {
    op,
    fileBytes: fileSize(filePath),
    walBytes: fileSize(`${filePath}-wal`),
    shmBytes: fileSize(`${filePath}-shm`),
    journalMode,
    pageSize,
    pageCount,
    freelistCount,
    wastedBytes: freelistCount * pageSize,
    sqliteVersion,
    integrity,
    checkpoint,
    ms: Math.round(performance.now() - started),
  }
}
