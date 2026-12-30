import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'

/**
 * Ensures the desktop agent has a per-machine encryption key for encrypted
 * model attributes (`ChangeOperation` row values), kept in the app's private
 * data directory with 0600 permissions so launch never blocks on a Keychain prompt.
 */
export function ensureEncryptionKey(dataDir?: string): string {
  if (process.env.APP_KEY)
    return process.env.APP_KEY
  if (dataDir) {
    const keyFile = join(dataDir, 'encryption.key')
    try {
      if (existsSync(keyFile)) {
        const stored = readFileSync(keyFile, 'utf8').trim()
        if (stored) {
          process.env.APP_KEY = stored
          return stored
        }
      }
      const generated = `base64:${randomBytes(32).toString('base64')}`
      mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 })
      writeFileSync(keyFile, `${generated}\n`, { mode: 0o600 })
      chmodSync(keyFile, 0o600)
      process.env.APP_KEY = generated
      return generated
    }
    catch { /* fall through to process-local key */ }
  }
  const ephemeral = `base64:${randomBytes(32).toString('base64')}`
  process.env.APP_KEY = ephemeral
  return ephemeral
}
