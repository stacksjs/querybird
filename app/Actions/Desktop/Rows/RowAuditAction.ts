import type { ResultColumn, RunEvent } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { readCatalogNow, rememberedCatalog } from '../../../QueryBird/catalog'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { quoteName, quoteTable, quoteValue } from '../../../QueryBird/sql/select'
import { maskRowCells, SENSITIVE_COLUMN_NAMES } from '../../../QueryBird/stacks/models'

export interface RowAuditEntry {
  id: string
  event: string
  actor: string
  summary: string
  createdAt: string
}

function pickCol(cols: readonly string[], candidates: readonly string[]): string | null {
  const lowerMap = new Map(cols.map(c => [c.toLowerCase(), c]))
  for (const name of candidates) {
    const found = lowerMap.get(name)
    if (found)
      return found
  }
  return null
}

function cellString(val: unknown): string {
  if (val === null || val === undefined)
    return ''
  if (typeof val === 'object' && 'text' in val)
    return String((val as { text: string }).text)
  return String(val)
}

export default new Action({
  name: 'Load per-row audit history',
  description: 'Reads recent model_audits or activities rows for a specific record.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      const about = runtime.pool.about(id)!
      if (about.nonSql)
        return { supported: false, sourceTable: null, entries: [] as RowAuditEntry[] }

      const tableName = String(request.get('table') ?? '').trim()
      const modelName = String(request.get('modelName') ?? '').trim()
      const recordId = String(request.get('recordId') ?? '').trim()
      if (!tableName || !recordId)
        return { supported: false, sourceTable: null, entries: [] as RowAuditEntry[] }

      const catalog = rememberedCatalog(connection) ?? await readCatalogNow(connection)
      const auditTable = catalog.tables.find(t => t.name.toLowerCase() === 'model_audits')
        ?? catalog.tables.find(t => t.name.toLowerCase() === 'activities')
      if (!auditTable)
        return { supported: false, sourceTable: null, entries: [] as RowAuditEntry[] }

      const colNames = auditTable.columns.map(c => c.name)
      const typeCol = pickCol(colNames, ['auditable_type', 'subject_type', 'model_type', 'model', 'table_name'])
      const idCol = pickCol(colNames, ['auditable_id', 'subject_id', 'model_id', 'record_id'])
      if (!idCol)
        return { supported: false, sourceTable: auditTable.name, entries: [] as RowAuditEntry[] }

      const orderCol = pickCol(colNames, ['created_at', 'id']) ?? colNames[0]!
      const ref = quoteTable({ schema: auditTable.schema && auditTable.schema !== catalog.schema ? auditTable.schema : null, name: auditTable.name }, about.dialect)
      const idExpr = /^\d+$/.test(recordId)
        ? `${quoteName(idCol, about.dialect)} = ${recordId}`
        : `${quoteName(idCol, about.dialect)} = ${quoteValue(recordId, about.dialect)}`

      const predicates = [idExpr]
      if (typeCol) {
        const typeCandidates = [...new Set([modelName, tableName, modelName.toLowerCase(), tableName.toLowerCase()].filter(Boolean))]
        if (typeCandidates.length) {
          const list = typeCandidates.map(v => quoteValue(v, about.dialect)).join(', ')
          predicates.push(`${quoteName(typeCol, about.dialect)} IN (${list})`)
        }
      }

      const sql = `SELECT * FROM ${ref} WHERE ${predicates.join(' AND ')} ORDER BY ${quoteName(orderCol, about.dialect)} DESC LIMIT 20`
      let columns: ResultColumn[] = []
      const rows: unknown[][] = []
      try {
        await runtime.pool.run(id, { lane: BROWSE, sql, limit: 20 }, (ev: RunEvent) => {
          if (ev.t === 'columns')
            columns = ev.columns
          else if (ev.t === 'rows')
            rows.push(...maskRowCells(columns, ev.rows, new Set<string>(SENSITIVE_COLUMN_NAMES)).rows)
        })
      }
      catch {
        return { supported: true, sourceTable: auditTable.name, entries: [] as RowAuditEntry[] }
      }

      const idxOf = (candidates: readonly string[]): number => {
        const lowerCols = columns.map(c => c.name.toLowerCase())
        for (const c of candidates) {
          const i = lowerCols.indexOf(c)
          if (i >= 0)
            return i
        }
        return -1
      }
      const pkIdx = idxOf(['id', 'uuid'])
      const eventIdx = idxOf(['event', 'action', 'description', 'name'])
      const actorIdx = idxOf(['user_id', 'causer_id', 'actor_id', 'actor'])
      const detailIdx = idxOf(['new_values', 'properties', 'changes', 'metadata', 'description'])
      const timeIdx = idxOf(['created_at', 'updated_at', 'logged_at'])

      const entries: RowAuditEntry[] = rows.map((row, idx) => ({
        id: pkIdx >= 0 ? cellString(row[pkIdx]) : String(idx),
        event: eventIdx >= 0 ? cellString(row[eventIdx]) || 'updated' : 'updated',
        actor: actorIdx >= 0 ? cellString(row[actorIdx]) : '',
        summary: detailIdx >= 0 ? cellString(row[detailIdx]).slice(0, 140) : '',
        createdAt: timeIdx >= 0 ? cellString(row[timeIdx]) : '',
      }))

      return { supported: true, sourceTable: auditTable.name, entries }
    })
  },
})
