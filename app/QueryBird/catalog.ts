import type { ConnectionRow } from './connections'
import type { Catalog } from './engines/types'
import CatalogSnapshot from '../Models/Desktop/CatalogSnapshot'
import { ensureOpen } from './connections'
import { BROWSE } from './engines/protocol'
import { runtime } from './runtime'

/** How many past structures are kept for each connection, to show later what changed. */
const KEPT_SNAPSHOTS = 20
const CATALOG_CACHE = new Map<number, Catalog>()

export function clearCatalogCache(connectionId?: number): void {
  if (connectionId !== undefined)
    CATALOG_CACHE.delete(connectionId)
  else
    CATALOG_CACHE.clear()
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
  // Row estimates change all the time. They are refreshed in place, so only a real change adds a snapshot.
  if (last?.hash === hash) {
    CatalogSnapshot.where('id', last.id).update({ payload, taken_at: new Date().toISOString() } as never)
    return catalog
  }
  CatalogSnapshot.create({ hash, payload, takenAt: new Date().toISOString(), connection_id: connection.id } as never)
  const cutoff = CatalogSnapshot.where('connection_id', connection.id).select('id').orderByDesc('id').skip(KEPT_SNAPSHOTS).first()
  if (cutoff)
    CatalogSnapshot.where('connection_id', connection.id).where('id', '<=', cutoff.id).delete()
  return catalog
}

export function structureHash(catalog: Catalog): string {
  const structure = { ...catalog, tables: catalog.tables.map(({ rows: _rows, bytes: _bytes, ...table }) => table) }
  return new Bun.CryptoHasher('sha256').update(JSON.stringify(structure)).digest('hex')
}
