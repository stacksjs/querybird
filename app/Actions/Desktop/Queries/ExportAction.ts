import type { PageRequest } from '../../../QueryBird/sql/select'
import { isAbsolute } from 'node:path'
import { Action } from '@stacksjs/actions'
import Transfer from '../../../Models/Desktop/Transfer'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, maskedColumnsForSql, maskedColumnsForTable } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { EXPORT_FORMATS } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { browseSql } from '../../../QueryBird/sql/browse'
import { selectSql } from '../../../QueryBird/sql/select'

export default new Action({
  name: 'Export',
  description: 'Writes every row of a table or a query to a file, masking sensitive columns by default (Rule 10).',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      const path = String(request.get('path') ?? '')
      const format = EXPORT_FORMATS.find(name => name === request.get('format'))
      if (!format || !isAbsolute(path))
        throw new EngineFailure({ message: 'Choose a format and a place for the file.', code: 'INCOMPLETE' })
      const page = request.get('page') as PageRequest | undefined
      const sql = page ? browseSql(dialect => selectSql(page, dialect), runtime.pool.about(id)!.dialect) : String(request.get('sql') ?? '')

      const includeMasked = request.get('includeMasked') === true
      const maskedSet = includeMasked
        ? new Set<string>()
        : (page?.table?.name ? maskedColumnsForTable(connection, page.table.name) : maskedColumnsForSql(connection, sql))

      const transfer = Transfer.create({
        connection_id: connection.id,
        kind: 'export',
        format,
        path,
        options: JSON.stringify({ includeMasked, table: page?.table?.name ?? null }),
        status: 'running',
        progress: 0,
        rowsDone: 0,
        rowsFailed: 0,
      } as never)

      try {
        const result = await runtime.pool.request(id, 'export', 'export', {
          lane: 'export',
          sql,
          format,
          path,
          ordered: Boolean(page?.key?.length),
          ...(page ? { table: page.table } : {}),
          ...(maskedSet.size ? { maskedColumns: [...maskedSet] } : {}),
        })
        Transfer.where('id', transfer.id).update({
          status: 'completed',
          progress: 100,
          rows_done: result.rows,
        } as never)
        return { ...result, maskedColumns: [...maskedSet] }
      }
      catch (error) {
        Transfer.where('id', transfer.id).update({
          status: 'failed',
          error_message: (error as Error).message.slice(0, 2000),
        } as never)
        throw error
      }
      finally {
        // Release ephemeral export SQLite worker so idle processes don't accumulate after exports.
        void runtime.pool.closeLane(id, 'export').catch(() => {})
      }
    })
  },
})
