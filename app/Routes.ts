import type { RouteRegistry } from '@stacksjs/router'
import { schema } from '../config/schema'

/**
 * The website and the desktop app serve different routes. The app is built
 * with `QUERYBIRD_SCHEMA=desktop` (scripts/desktop.ts), so its agent carries
 * only `routes/desktop.ts`, and the site never answers those.
 */
const site: RouteRegistry = { api: 'api' }
const desktop: RouteRegistry = { desktop: { path: 'desktop', prefix: '/api/desktop' } }

export default schema === 'desktop' ? desktop : site
