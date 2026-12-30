import type { ConnectionRow } from './connections'
import type { Catalog } from './engines/types'
import CatalogSnapshot from '../Models/Desktop/CatalogSnapshot'
import { ensureOpen } from './connections'
import { BROWSE } from './engines/protocol'
import { runtime } from './runtime'

/** How many past structures are kept for each connection, to show later what changed. */
const KEPT_SNAPSHOTS = 20
const CATALOG_CACHE = new Map<number, Catalog>()

const CATALOG_PAYLOAD_CACHE = new Map<number, string>()

export function clearCatalogCache(connectionId?: number): void {
  if (connectionId !== undefined) {
    CATALOG_CACHE.delete(connectionId)
    CATALOG_PAYLOAD_CACHE.delete(connectionId)
  }
  else {
    CATALOG_CACHE.clear()
    CATALOG_PAYLOAD_CACHE.clear()
  }
}

/** The structure as it was last seen, without connecting (in-memory hot cache backed by CatalogSnapshot). */
export function rememberedCatalog(connection: ConnectionRow): Catalog | null {
  const cached = CATALOG_CACHE.get(connection.id)
  if (cached)
    return cached
  const snapshot = CatalogSnapshot.where('connection_id', connection.id).orderByDesc('id').first()
  if (!snapshot)
    return null
  const parsed = JSON.parse(String(snapshot.payload)) as Catalog
  CATALOG_CACHE.set(connection.id, parsed)
  return parsed
}

/** Reads the structure from the database and remembers it when it changed. */
export async function readCatalogNow(connection: ConnectionRow): Promise<Catalog> {
  await ensureOpen(connection)
  const catalog = await runtime.pool.request(connection.uuid!, BROWSE, 'catalog', {})
  CATALOG_CACHE.set(connection.id, catalog)
  const last = CatalogSnapshot.where('connection_id', connection.id).select('id', 'hash').orderByDesc('id').first()
  const hash = structureHash(catalog)
  const payload = JSON.stringify(catalog)
  const prevPayload = CATALOG_PAYLOAD_CACHE.get(connection.id)
  CATALOG_PAYLOAD_CACHE.set(connection.id, payload)
  // Row estimates change all the time. They are refreshed in place, so only a real change adds a snapshot.
  if (last?.hash === hash) {
    if (prevPayload !== payload)
      CatalogSnapshot.where('id', last.id).update({ payload, taken_at: new Date().toISOString() } as never)
    return catalog
  }
  CatalogSnapshot.create({ hash, payload, takenAt: new Date().toISOString(), connection_id: connection.id } as never)
  const cutoff = CatalogSnapshot.where('connection_id', connection.id).select('id').orderByDesc('id').skip(KEPT_SNAPSHOTS).first()
  if (cutoff)
    CatalogSnapshot.where('connection_id', connection.id).where('id', '<=', cutoff.id).delete()
  return catalog
}

const HASH_REPLACER = (key: string, value: unknown): unknown => (key === 'rows' || key === 'bytes') ? undefined : value

export function structureHash(catalog: Catalog): string {
  return new Bun.CryptoHasher('sha256').update(JSON.stringify(catalog, HASH_REPLACER)).digest('hex')
}
