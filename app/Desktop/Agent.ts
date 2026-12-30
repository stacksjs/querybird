import type { WebviewAgentModule } from '@stacksjs/desktop-build'
import { runtime } from '../QueryBird/runtime'
import { ensureEncryptionKey } from './Prepare'

/**
 * QueryBird inside the framework's desktop launcher, which owns the port, the
 * single instance, the session cookie and the migrations.
 */
export default {
  start({ origin, dataDir }) {
    ensureEncryptionKey(dataDir)
    console.error(`[querybird] agent ready at ${origin}`)
  },
  stop() {
    runtime.pool.closeAll()
    runtime.tinker.closeAll()
    runtime.ssh.closeAll()
  },
} satisfies WebviewAgentModule
