import type { DeepLinkTarget } from './stacks/project-ops'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseQueryBirdUri } from './stacks/project-ops'

export interface PendingDeepLink extends DeepLinkTarget {
  file?: string
  receivedAt: string
}

const queue: PendingDeepLink[] = []

/** Accepts a `querybird://...` URI or a local `.sqlite`/`.db` file path from launch or second-instance args. */
export function enqueueLaunchTarget(launch?: { url?: string, args?: string[], cwd?: string }): PendingDeepLink | null {
  if (!launch)
    return null
  const candidates: string[] = []
  if (launch.url)
    candidates.push(launch.url)
  for (const arg of launch.args ?? []) {
    if (arg && !arg.startsWith('-'))
      candidates.push(arg)
  }
  for (const raw of candidates) {
    if (raw.startsWith('querybird://')) {
      const parsed = parseQueryBirdUri(raw)
      if (parsed && (parsed.project || parsed.connection || parsed.table)) {
        const entry: PendingDeepLink = { ...parsed, receivedAt: new Date().toISOString() }
        queue.push(entry)
        return entry
      }
    }
    if (/\.(?:sqlite3?|db3?)$/i.test(raw)) {
      const abs = resolve(launch.cwd || process.cwd(), raw)
      if (existsSync(abs)) {
        const entry: PendingDeepLink = { file: abs, receivedAt: new Date().toISOString() }
        queue.push(entry)
        return entry
      }
    }
  }
  return null
}

/** Returns and removes the oldest pending deep-link target so the window can navigate to it. */
export function consumeDeepLink(): PendingDeepLink | null {
  return queue.shift() ?? null
}

export function peekDeepLinks(): readonly PendingDeepLink[] {
  return queue
}
