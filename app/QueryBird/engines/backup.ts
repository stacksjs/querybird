import type { ConnectionTarget } from './types'
import { Database } from 'bun:sqlite'
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { extname, isAbsolute, resolve } from 'node:path'
import { quoteValue } from '../sql/select'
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

/** Creates an atomic SQLite snapshot via VACUUM INTO or a SQL dump via pg_dump / mysqldump. */
export async function backupDatabase(target: ConnectionTarget, destination: string): Promise<BackupResult> {
  if (!isAbsolute(destination))
    throw new EngineFailure({ message: 'Choose a destination file path for the backup.', code: 'INCOMPLETE' })
  const started = performance.now()

  if (target.engine === 'sqlite') {
    if (!target.file)
      throw new EngineFailure({ message: 'This SQLite connection has no file path.', code: 'INCOMPLETE' })
    const src = resolve(target.file)
    const dst = resolve(destination)
    if (src === dst)
      throw new EngineFailure({ message: 'Choose a different file path than the open SQLite database.', code: 'BAD_PATH' })
    if (existsSync(dst))
      unlinkSync(dst)
    const db = new Database(src, { readonly: true })
    try {
      db.run(`VACUUM INTO ${quoteValue(dst, 'sqlite')}`)
    }
    finally {
      db.close()
    }
    return { format: 'sqlite', bytes: statSync(dst).size, ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  if (target.engine === 'postgres') {
    const args = ['pg_dump', '--host', target.host ?? '127.0.0.1', '--port', String(target.port ?? 5432)]
    if (target.username)
      args.push('--username', target.username)
    if (target.database)
      args.push('--dbname', target.database)
    args.push('--file', destination, '--no-password')
    await runCli(
      args,
      pgEnv(target),
      'pg_dump was not found on PATH. Install PostgreSQL client tools to back up PostgreSQL databases.',
    )
    return { format: 'sql', bytes: statSync(destination).size, ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  if (target.engine === 'mysql' || target.engine === 'mariadb') {
    const args = ['mysqldump', `--host=${target.host ?? '127.0.0.1'}`, `--port=${target.port ?? 3306}`]
    if (target.username)
      args.push(`--user=${target.username}`)
    args.push('--single-transaction', '--quick', `--result-file=${destination}`, target.database ?? '')
    await runCli(
      args,
      mysqlEnv(target),
      'mysqldump was not found on PATH. Install MySQL or MariaDB client tools to back up this database.',
    )
    return { format: 'sql', bytes: statSync(destination).size, ms: Math.round((performance.now() - started) * 10) / 10 }
  }

  throw new EngineFailure({ message: 'Backup is supported for SQLite, PostgreSQL, MySQL and MariaDB connections.', code: 'UNSUPPORTED' })
}

/** Restores a SQLite snapshot or SQL dump into a writable connection. */
export async function restoreDatabase(target: ConnectionTarget, sourcePath: string): Promise<RestoreResult> {
  if (target.readonly)
    throw new EngineFailure({ message: 'This connection is read-only, so it cannot be restored.', code: 'READ_ONLY' })
  if (!isAbsolute(sourcePath) || !existsSync(sourcePath))
    throw new EngineFailure({ message: 'Choose an existing backup file to restore.', code: 'NOT_FOUND' })
  const started = performance.now()
  const ext = extname(sourcePath).toLowerCase()

  if (target.engine === 'sqlite') {
    if (!target.file)
      throw new EngineFailure({ message: 'This SQLite connection has no file path.', code: 'INCOMPLETE' })
    const src = resolve(sourcePath)
    const dst = resolve(target.file)
    if (src === dst)
      throw new EngineFailure({ message: 'The backup file is already the active database.', code: 'BAD_PATH' })

    if (ext === '.sql') {
      const sql = await Bun.file(src).text()
      const db = new Database(dst)
      try {
        db.run('BEGIN')
        db.run(sql)
        db.run('COMMIT')
      }
      catch (error) {
        try {
          db.run('ROLLBACK')
        }
        catch { /* ignore */ }
        throw new EngineFailure({ message: (error as Error).message || 'Could not restore SQL script.', code: 'RESTORE_FAILED' })
      }
      finally {
        db.close()
      }
      return { format: 'sql', ms: Math.round((performance.now() - started) * 10) / 10 }
    }

    const header = readFileSync(src).subarray(0, 16).toString('utf8')
    if (header !== SQLITE_MAGIC)
      throw new EngineFailure({ message: 'This file is not a valid SQLite 3 database backup.', code: 'BAD_FORMAT' })

    const tempPath = `${dst}.qb-restore-${Date.now()}`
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
