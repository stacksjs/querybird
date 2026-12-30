import type { ColumnMeta } from '../../../QueryBird/sql/changes'
import type { TableRef } from '../../../QueryBird/sql/select'
import { Action } from '@stacksjs/actions'
import { isAbsolute } from 'node:path'
import QueryRun from '../../../Models/Desktop/QueryRun'
import Transfer from '../../../Models/Desktop/Transfer'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { detailOf, EngineFailure } from '../../../QueryBird/engines/errors'
import { readImportFile } from '../../../QueryBird/engines/import'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'Import rows',
  description: 'Imports rows from a CSV or JSON file into a table inside one transaction.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      if (connection.access_mode === 'readonly')
        throw new EngineFailure({ message: 'This connection is read-only, so rows cannot be imported.', code: 'READ_ONLY' })
      if (connection.environment === 'production' && String(request.get('confirmName') ?? '').trim() !== connection.name)
        throw new EngineFailure({ message: `Type "${connection.name}" to confirm importing into production.`, code: 'CONFIRM_PRODUCTION' })

      const path = String(request.get('path') ?? '')
      const format = request.get('format') === 'json' ? 'json' : 'csv'
      const table = request.get('table') as TableRef | undefined
      const columns = (request.get('columns') ?? []) as ColumnMeta[]
      const mapping = request.get('mapping') as Record<string, string> | undefined
      if (!isAbsolute(path) || !table?.name || !columns.length)
        throw new EngineFailure({ message: 'Choose a file, target table and columns to import.', code: 'INCOMPLETE' })

      await ensureOpen(connection)
      const emptyAsNull = request.get('emptyAsNull') !== false
      const parsed = await readImportFile(path, format, { emptyAsNull })
      const mappedRows = parsed.rows.map((source) => {
        const target: Record<string, string | null> = {}
        for (const col of columns) {
          const fromKey = mapping?.[col.name] ?? col.name
          target[col.name] = fromKey in source ? source[fromKey]! : null
        }
        return target
      })

      const transfer = Transfer.create({
        kind: 'import',
        format,
        path,
        options: JSON.stringify({ table, columns: columns.map(c => c.name), emptyAsNull }),
        status: 'running',
        progress: 0,
        rowsDone: 0,
        rowsFailed: 0,
        connection_id: connection.id,
      } as never)

      const startedAt = new Date().toISOString()
      const BATCH_SIZE = 500
      let insertedTotal = 0
      let elapsedMs = 0
      try {
        for (let from = 0; from < mappedRows.length; from += BATCH_SIZE) {
          const slice = mappedRows.slice(from, from + BATCH_SIZE)
          const res = await runtime.pool.request(id, 'import', 'importRows', { lane: 'import', table, columns, rows: slice })
          insertedTotal += res.inserted
          elapsedMs += res.ms
          const progress = mappedRows.length ? Math.min(100, Math.round((insertedTotal / mappedRows.length) * 100)) : 100
          Transfer.where('id', transfer.id).update({ progress, rows_done: insertedTotal } as never)
        }
        Transfer.where('id', transfer.id).update({ status: 'completed', progress: 100, rows_done: insertedTotal } as never)
        QueryRun.create({ body: `IMPORT ${format.toUpperCase()} (${insertedTotal} rows) INTO ${table.name}`, status: 'ok', source: 'import', durationMs: Math.round(elapsedMs), affectedRows: insertedTotal, startedAt, connection_id: connection.id } as never)
        return { transfer: Transfer.find(transfer.id)!.toJSON(), inserted: insertedTotal, ms: Math.round(elapsedMs * 10) / 10 }
      }
      catch (error) {
        const detail = detailOf(error)
        Transfer.where('id', transfer.id).update({ status: 'failed', rows_failed: mappedRows.length, error_message: detail.message.slice(0, 4000) } as never)
        QueryRun.create({ body: `IMPORT ${format.toUpperCase()} INTO ${table.name}`, status: 'failed', source: 'import', durationMs: 0, errorMessage: detail.message.slice(0, 4000), startedAt, connection_id: connection.id } as never)
        throw error
      }
      finally {
        // Release ephemeral import SQLite worker so idle processes don't accumulate after imports.
        void runtime.pool.closeLane(id, 'import').catch(() => {})
      }
    })
  },
})
