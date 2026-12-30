import type { ConnectionRow } from './connections'
import type { Catalog } from './engines/types'
import CatalogSnapshot from '../Models/Desktop/CatalogSnapshot'
import { ensureOpen } from './connections'
import { BROWSE } from './engines/protocol'
import { runtime } from './runtime'

/** How many past structures are kept for each connection, to show later what changed. */
const KEPT_SNAPSHOTS = 20

/** The structure as it was last seen, without connecting. */
export function rememberedCatalog(connection: ConnectionRow): Catalog | null {
  const snapshot = CatalogSnapshot.where('connection_id', connection.id).orderByDesc('id').first()
  return snapshot ? JSON.parse(String(snapshot.payload)) as Catalog : null
}

/** Reads the structure from the database and remembers it when it changed. */
export async function readCatalogNow(connection: ConnectionRow): Promise<Catalog> {
  await ensureOpen(connection)
  const catalog = await runtime.pool.request(connection.uuid!, BROWSE, 'catalog', {})
  const last = CatalogSnapshot.where('connection_id', connection.id).orderByDesc('id').first()
  const hash = structureHash(catalog)
  const payload = JSON.stringify(catalog)
  // Row estimates change all the time. They are refreshed in place, so only a real change adds a snapshot.
  if (last?.hash === hash) {
    CatalogSnapshot.where('id', last.id).update({ payload, taken_at: new Date().toISOString() } as never)
    return catalog
  }
  CatalogSnapshot.create({ hash, payload, takenAt: new Date().toISOString(), connection_id: connection.id } as never)
  for (const old of CatalogSnapshot.where('connection_id', connection.id).orderByDesc('id').get().slice(KEPT_SNAPSHOTS))
    CatalogSnapshot.where('id', old.id).delete()
  return catalog
}

export function structureHash(catalog: Catalog): string {
  const structure = { ...catalog, tables: catalog.tables.map(({ rows: _rows, bytes: _bytes, ...table }) => table) }
  return new Bun.CryptoHasher('sha256').update(JSON.stringify(structure)).digest('hex')
}
