import { randomBytes } from 'node:crypto'
import process from 'node:process'
import { keychain } from '../QueryBird/secrets'

const ENCRYPTION_KEY_NAME = 'app.encryption_key'

/**
 * Ensures the desktop agent has a per-machine encryption key for encrypted
 * model attributes (`ChangeOperation` row values), kept in the OS keychain.
 */
export default async function prepareDesktop(): Promise<void> {
  if (process.env.APP_KEY)
    return
  try {
    let key = await keychain.get(ENCRYPTION_KEY_NAME)
    if (!key) {
      key = `base64:${randomBytes(32).toString('base64')}`
      await keychain.set(ENCRYPTION_KEY_NAME, key)
    }
    process.env.APP_KEY = key
  }
  catch {
    // Headless test environments without a keychain fall back to a process-local key.
    process.env.APP_KEY = `base64:${randomBytes(32).toString('base64')}`
  }
}
