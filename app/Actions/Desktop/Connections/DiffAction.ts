import type { Catalog } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import CatalogSnapshot from '../../../Models/Desktop/CatalogSnapshot'
import { answer } from '../../../QueryBird/answer'
import { readCatalogNow, rememberedCatalog } from '../../../QueryBird/catalog'
import { findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { diffCatalogs } from '../../../QueryBird/sql/schema-diff'

export default new Action({
  name: 'Diff two schemas',
  description: 'Compares two catalog snapshots of a connection or compares the connection with another connection.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const body = request.all() as {
        fromSnapshotId?: number
        toSnapshotId?: number
        targetConnectionId?: string
      }

      if (body.targetConnectionId) {
        const target = findConnection(body.targetConnectionId)
        if (target.engine === 'redis' || target.engine === 'dynamodb')
          throw new EngineFailure({ message: `Schema diff is only supported for SQL connections (${target.name} is ${target.engine}).`, code: 'DIFF_UNSUPPORTED' })
        const fromCatalog = rememberedCatalog(connection) ?? await readCatalogNow(connection)
        const toCatalog = rememberedCatalog(target) ?? await readCatalogNow(target)
        return {
          mode: 'connection',
          fromLabel: connection.name,
          toLabel: target.name,
          diff: diffCatalogs(fromCatalog, toCatalog, fromCatalog.dialect),
        }
      }

      const fromId = Number(body.fromSnapshotId)
      const toId = Number(body.toSnapshotId)
      if (!Number.isInteger(fromId) || !Number.isInteger(toId))
        throw new EngineFailure({ message: 'Choose two snapshots or another connection to compare.', code: 'DIFF_INVALID' })

      const fromRow = CatalogSnapshot.where('connection_id', connection.id).where('id', fromId).first()
      const toRow = CatalogSnapshot.where('connection_id', connection.id).where('id', toId).first()
      if (!fromRow || !toRow)
        throw new EngineFailure({ message: 'One of the selected schema snapshots is no longer available.', code: 'DIFF_NOT_FOUND' })

      const fromCatalog = JSON.parse(String(fromRow.payload)) as Catalog
      const toCatalog = JSON.parse(String(toRow.payload)) as Catalog
      return {
        mode: 'snapshot',
        fromLabel: `Snapshot #${fromRow.id} (${String(fromRow.taken_at ?? '').slice(0, 19).replace('T', ' ')})`,
        toLabel: `Snapshot #${toRow.id} (${String(toRow.taken_at ?? '').slice(0, 19).replace('T', ' ')})`,
        diff: diffCatalogs(fromCatalog, toCatalog, toCatalog.dialect),
      }
    })
  },
})
