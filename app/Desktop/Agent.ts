import type { WebviewAgentModule } from '@stacksjs/desktop-build'
import { join } from 'node:path'
import { enqueueLaunchTarget } from '../QueryBird/deeplink'
import { closePreferencesStore, initPreferencesStore } from '../QueryBird/preferences'
import { runtime } from '../QueryBird/runtime'
import { ensureEncryptionKey } from './Prepare'
import { startAgentSchedule } from './schedule'

let stopSchedule: (() => void) | null = null

/**
 * QueryBird inside the framework's desktop launcher, which owns the port, the
 * single instance, the session cookie and the migrations.
 */
export default {
  start({ origin, dataDir, launch }) {
    ensureEncryptionKey(dataDir)
    initPreferencesStore(join(dataDir, 'querybird.sqlite'))
    enqueueLaunchTarget(launch)
    stopSchedule = startAgentSchedule()
    console.error(`[querybird] agent ready at ${origin}`)
  },
  secondInstance(launch) {
    enqueueLaunchTarget(launch)
  },
  stop() {
    stopSchedule?.()
    stopSchedule = null
    closePreferencesStore()
    runtime.pool.closeAll()
    runtime.tinker.closeAll()
    runtime.ssh.closeAll()
  },
} satisfies WebviewAgentModule
