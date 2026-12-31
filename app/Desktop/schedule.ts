import ChangeOperation from '../Models/Desktop/ChangeOperation'
import ChangeSet from '../Models/Desktop/ChangeSet'
import Connection from '../Models/Desktop/Connection'
import { pruneHistory } from '../QueryBird/history'
import { getLicenseStatus, recheckLicenseKey } from '../QueryBird/licensing'
import { runtime } from '../QueryBird/runtime'

const REAP_INTERVAL_MS = 2 * 60_000
const HOUSEKEEPING_INTERVAL_MS = 15 * 60_000
/** Keep undo payloads for 24 hours after a ChangeSet is applied, then clear encrypted row snapshots (Section 5). */
const UNDO_RETENTION_MS = 24 * 60 * 60 * 1000

const scrubbedChangeSets = new Set<number>()

/** Scrubs encrypted before/after row payloads on applied ChangeSets whose undo window has closed without decrypting rows. */
export function purgeExpiredUndoPayloads(nowMs = Date.now()): number {
  const cutoff = new Date(nowMs - UNDO_RETENTION_MS).toISOString()
  const expired = ChangeSet.where('status', 'applied').where('applied_at', '<=', cutoff).select('id', 'applied_at').get()
  const toScrub: number[] = []
  for (const cs of expired) {
    if (scrubbedChangeSets.has(cs.id))
      continue
    if (!cs.applied_at)
      continue
    toScrub.push(cs.id)
  }
  if (!toScrub.length)
    return 0
  ChangeOperation.whereIn('change_set_id', toScrub).update({ before: null, after: null, row_key: null } as never)
  for (const id of toScrub)
    scrubbedChangeSets.add(id)
  return toScrub.length
}

/**
 * Starts the compiled desktop agent's background maintenance timers (Section 7):
 * - Reap idle SSH tunnels and idle Tinker sessions
 * - Scrub expired undo payloads and prune old query history
 * - Recheck license offline-grace status
 */
export function startAgentSchedule(): () => void {
  const reapTimer = setInterval(() => {
    try {
      runtime.ssh.reapIdle()
      runtime.tinker.reapIdle()
    }
    catch { /* never crash background timer */ }
  }, REAP_INTERVAL_MS)
  reapTimer.unref?.()

  const housekeepingTimer = setInterval(() => {
    try {
      purgeExpiredUndoPayloads()
      for (const conn of Connection.all())
        pruneHistory(conn)
      void getLicenseStatus()
        .then(status => status.needsRecheck ? recheckLicenseKey() : undefined)
        .catch(() => {})
    }
    catch { /* never crash background timer */ }
  }, HOUSEKEEPING_INTERVAL_MS)
  housekeepingTimer.unref?.()

  return () => {
    clearInterval(reapTimer)
    clearInterval(housekeepingTimer)
  }
}
