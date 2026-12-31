import type { ConnectionTarget } from './types'
import { Database } from 'bun:sqlite'
import { Buffer } from 'node:buffer'
import { closeSync, copyFileSync, existsSync, openSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { quoteName, quoteValue } from '../sql/select'
import { EngineFailure } from './errors'

const SQLITE_MAGIC = 'SQLite format 3\0'

export interface BackupResult {
  format: 'sqlite' | 'sql'
  bytes: number
  ms: number
}

export interface RestoreResult {
  format: 'sqlite' | 'sql'
  ms: number
}

function canonicalPath(filePath: string): string {
  const abs = resolve(filePath)
  try {
    return realpathSync(abs)
  }
  catch {
    try {
      return join(realpathSync(dirname(abs)), basename(abs))
    }
    catch {
      return abs
    }
  }
}

function assertWritableDestination(destination: string, activeFile?: string): string {
  if (!isAbsolute(destination))
    throw new EngineFailure({ message: 'Choose a destination file path for the backup.', code: 'INCOMPLETE' })
  const dst = resolve(destination)
  const parent = dirname(dst)
  if (!existsSync(parent) || !statSync(parent).isDirectory())
    throw new EngineFailure({ message: `The folder "${parent}" does not exist.`, code: 'BAD_PATH' })
  if (existsSync(dst) && statSync(dst).isDirectory())
    throw new EngineFailure({ message: 'Choose a file path, not a folder, for the backup.', code: 'BAD_PATH' })
  if (activeFile && canonicalPath(dst) === canonicalPath(activeFile))
    throw new EngineFailure({ message: 'Choose a different file path than the open SQLite database.', code: 'BAD_PATH' })
  return dst
}

function readSqliteHeader(filePath: string): string {
  const buf = Buffer.alloc(16)
  const fd = openSync(filePath, 'r')
  try {
    const n = readSync(fd, buf, 0, 16, 0)
    return buf.subarray(0, n).toString('utf8')
  }
  finally {
    closeSync(fd)
  }
}

function sqliteDumpLiteral(value: unknown): string {
  if (value === null || value === undefined)
    return 'NULL'
  if (typeof value === 'bigint')
    return String(value)
  if (typeof value === 'number')
    return Number.isFinite(value) ? (Number.isInteger(value) && Math.abs(value) < 1e15 ? value.toFixed(1) : String(value)) : 'NULL'
  if (value instanceof Uint8Array)
    return `X'${Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex')}'`
  return quoteValue(String(value), 'sqlite')
}

function dumpSqliteToSql(src: string, dst: string): void {
  const db = new Database(src, { readonly: true, safeIntegers: true })
  const tempPath = `${dst}.qb-dump-${process.pid}-${Date.now()}`
  try {
    const chunks: string[] = ['PRAGMA foreign_keys = OFF;\nBEGIN TRANSACTION;\n']
    const tables = db.query(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid`).all() as Array<{ name: string, sql: string }>
    for (const table of tables) {
      chunks.push(`${table.sql.trim().replace(/;+$/, '')};\n`)
      const quoted = quoteName(table.name, 'sqlite')
      const stmt = db.prepare(`SELECT * FROM ${quoted}`)
      try {
        const rows = stmt.values() as unknown[][]
        for (let r = 0; r < rows.length; r++) {
          const vals = rows[r]!.map(sqliteDumpLiteral).join(', ')
          chunks.push(`INSERT INTO ${quoted} VALUES (${vals});\n`)
        }
      }
      finally {
        stmt.finalize()
      }
    }
    const extras = db.query(`SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger', 'view') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid`).all() as Array<{ sql: string }>
    for (const item of extras)
      chunks.push(`${item.sql.trim().replace(/;+$/, '')};\n`)
    chunks.push('COMMIT;\nPRAGMA foreign_keys = ON;\n')
    writeFileSync(tempPath, chunks.join(''), 'utf8')
    renameSync(tempPath, dst)
  }
  catch (error) {
    if (existsSync(tempPath))
      unlinkSync(tempPath)
    throw error
  }
  finally {
    db.close()
  }
}

function scriptManagesTransaction(sql: string): boolean {
  const stripped = sql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/'(?:''|[^'])*'/g, '\'\'')
  return /(?:^|;)\s*BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE|TRANSACTION))?\b/i.test(stripped)
}

function runCli(args: string[], env: Record<string, string | undefined>, missingHint: string, stdinFile?: string): Promise<void> {
  return new Promise((resolveDone, rejectDone) => {
    try {
      const proc = Bun.spawn(args, {
        env: env as Record<string, string>,
        stdin: stdinFile ? Bun.file(stdinFile) : 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      })
      void Promise.all([proc.exited, new Response(proc.stderr).text()]).then(([code, stderr]) => {
        if (code === 0)
          return resolveDone()
        rejectDone(new EngineFailure({
          message: stderr.trim().slice(0, 800) || `${args[0]} exited with code ${code}.`,
          code: 'BACKUP_FAILED',
        }))
      })
    }
    catch (error) {
      const msg = (error as Error).message || ''
      if (/ENOENT|Executable not found/i.test(msg))
        return rejectDone(new EngineFailure({ message: missingHint, code: 'TOOL_MISSING' }))
      rejectDone(new EngineFailure({ message: msg || `Could not run ${args[0]}.`, code: 'BACKUP_FAILED' }))
    }
  })
}

function pgEnv(target: ConnectionTarget): Record<string, string | undefined> {
  return {
    ...process.env,
    ...(target.password ? { PGPASSWORD: target.password } : {}),
    PGSSLMODE: target.tls === 'off' ? 'disable' : target.tls === 'verify' ? 'verify-full' : target.tls === 'require' ? 'require' : 'prefer',
  }
}

function mysqlEnv(target: ConnectionTarget): Record<string, string | undefined> {
  return {
    ...process.env,
    ...(target.password ? { MYSQL_PWD: target.password } : {}),
  }
}

/** Creates an atomic SQLite snapshot via VACUUM INTO, a SQLite SQL dump for `.sql` targets, or a dump via pg_dump / mysqldump. */
export async function backupDatabase(target: ConnectionTarget, destination: string): Promise<BackupResult> {
  const started = performance.now()

  if (target.engine === 'sqlite') {
    if (!target.file)
      throw new EngineFailure({ message: 'This SQLite connection has no file path.', code: 'INCOMPLETE' })
    const src = resolve(target.file)
    const dst = assertWritableDestination(destination, src)
    if (extname(dst).toLowerCase() === '.sql') {
      dumpSqliteToSql(src, dst)
      return { format: 'sql', bytes: statSync(dst).size, ms: Math.round((performance.now() - started) * 10) / 10 }
    }
    const tempPath = `${dst}.qb-backup-${process.pid}-${Date.now()}`
    const db = new Database(src, { readonly: true })
    try {
      db.run(`VACUUM INTO ${quoteValue(tempPath, 'sqlite')}`)
      renameSync(tempPath, dst)
    }
    catch (error) {
      if (existsSync(tempPath))
        unlinkSync(tempPath)
      throw error
    }
    finally {
      db.close()
    }
    return { format: 'sqlite', bytes: statSync(dst).size, ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  const dst = assertWritableDestination(destination)

  if (target.engine === 'postgres') {
    const args = ['pg_dump', '--host', target.host ?? '127.0.0.1', '--port', String(target.port ?? 5432)]
    if (target.username)
      args.push('--username', target.username)
    if (target.database)
      args.push('--dbname', target.database)
    args.push('--file', dst, '--no-password')
    await runCli(
      args,
      pgEnv(target),
      'pg_dump was not found on PATH. Install PostgreSQL client tools to back up PostgreSQL databases.',
    )
    return { format: 'sql', bytes: statSync(dst).size, ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  if (target.engine === 'mysql' || target.engine === 'mariadb') {
    const args = ['mysqldump', `--host=${target.host ?? '127.0.0.1'}`, `--port=${target.port ?? 3306}`]
    if (target.username)
      args.push(`--user=${target.username}`)
    args.push('--single-transaction', '--quick', `--result-file=${dst}`, target.database ?? '')
    await runCli(
      args,
      mysqlEnv(target),
      'mysqldump was not found on PATH. Install MySQL or MariaDB client tools to back up this database.',
    )
    return { format: 'sql', bytes: statSync(dst).size, ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  throw new EngineFailure({ message: 'Backup is supported for SQLite, PostgreSQL, MySQL and MariaDB connections.', code: 'UNSUPPORTED' })
}

/** Restores a SQLite snapshot or SQL dump into a writable connection. */
export async function restoreDatabase(target: ConnectionTarget, sourcePath: string): Promise<RestoreResult> {
  if (target.readonly)
    throw new EngineFailure({ message: 'This connection is read-only, so it cannot be restored.', code: 'READ_ONLY' })
  if (!isAbsolute(sourcePath) || !existsSync(sourcePath) || statSync(sourcePath).isDirectory())
    throw new EngineFailure({ message: 'Choose an existing backup file to restore.', code: 'NOT_FOUND' })
  const started = performance.now()
  const ext = extname(sourcePath).toLowerCase()

  if (target.engine === 'sqlite') {
    if (!target.file)
      throw new EngineFailure({ message: 'This SQLite connection has no file path.', code: 'INCOMPLETE' })
    const src = resolve(sourcePath)
    const dst = resolve(target.file)
    if (canonicalPath(src) === canonicalPath(dst))
      throw new EngineFailure({ message: 'The backup file is already the active database.', code: 'BAD_PATH' })

    if (ext === '.sql') {
      if (readSqliteHeader(src) === SQLITE_MAGIC)
        throw new EngineFailure({ message: 'This .sql file is a binary SQLite database, not a SQL script. Rename it to .sqlite to restore it.', code: 'BAD_FORMAT' })
      const sql = await Bun.file(src).text()
      const db = new Database(dst)
      const ownsTx = scriptManagesTransaction(sql)
      try {
        if (!ownsTx)
          db.exec('BEGIN')
        db.exec(sql)
        if (!ownsTx && db.inTransaction)
          db.exec('COMMIT')
      }
      catch (error) {
        try {
          if (db.inTransaction)
            db.exec('ROLLBACK')
        }
        catch { /* ignore */ }
        throw new EngineFailure({ message: (error as Error).message || 'Could not restore SQL script.', code: 'RESTORE_FAILED' })
      }
      finally {
        db.close()
      }
      return { format: 'sql', ms: Math.round((performance.now() - started) * 10) / 10 }
    }

    if (readSqliteHeader(src) !== SQLITE_MAGIC)
      throw new EngineFailure({ message: 'This file is not a valid SQLite 3 database backup.', code: 'BAD_FORMAT' })

    const tempPath = `${dst}.qb-restore-${process.pid}-${Date.now()}`
    copyFileSync(src, tempPath)
    try {
      for (const sidecar of [`${dst}-wal`, `${dst}-shm`]) {
        if (existsSync(sidecar))
          unlinkSync(sidecar)
      }
      renameSync(tempPath, dst)
    }
    catch (error) {
      if (existsSync(tempPath))
        unlinkSync(tempPath)
      throw error
    }
    return { format: 'sqlite', ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  if (target.engine === 'postgres') {
    const args = ['psql', '--host', target.host ?? '127.0.0.1', '--port', String(target.port ?? 5432)]
    if (target.username)
      args.push('--username', target.username)
    if (target.database)
      args.push('--dbname', target.database)
    args.push('--set=ON_ERROR_STOP=1', '--file', sourcePath)
    await runCli(
      args,
      pgEnv(target),
      'psql was not found on PATH. Install PostgreSQL client tools to restore PostgreSQL dumps.',
    )
    return { format: 'sql', ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  if (target.engine === 'mysql' || target.engine === 'mariadb') {
    const args = ['mysql', `--host=${target.host ?? '127.0.0.1'}`, `--port=${target.port ?? 3306}`]
    if (target.username)
      args.push(`--user=${target.username}`)
    if (target.database)
      args.push(target.database)
    await runCli(
      args,
      mysqlEnv(target),
      'mysql CLI was not found on PATH. Install MySQL or MariaDB client tools to restore dumps.',
      sourcePath,
    )
    return { format: 'sql', ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  throw new EngineFailure({ message: 'Restore is supported for SQLite, PostgreSQL, MySQL and MariaDB connections.', code: 'UNSUPPORTED' })
}
