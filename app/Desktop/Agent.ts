import type { WebviewAgentModule } from '@stacksjs/desktop-build'

/**
 * QueryBird inside the framework's desktop launcher, which owns the port, the
 * single instance, the session cookie and the migrations. Engine workers,
 * tunnels and project sessions start from here.
 */
export default {
  start({ origin }) {
    console.error(`[querybird] agent ready at ${origin}`)
  },
} satisfies WebviewAgentModule
