import type { ResultColumn, RunEvent } from '../../../QueryBird/engines/types'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { readCatalogNow, rememberedCatalog } from '../../../QueryBird/catalog'
import { ensureOpen, findConnection, projectOf } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { quoteName, quoteTable, quoteValue } from '../../../QueryBird/sql/select'
import { maskRowCells, readProjectModels, SENSITIVE_COLUMN_NAMES } from '../../../QueryBird/stacks/models'

export interface RelatedGroup {
  label: string
  kind: 'foreign-key' | 'belongsTo' | 'hasMany' | 'hasOne'
  targetTable: string
  targetColumn: string
  matchValue: string
  columns: ResultColumn[]
  rows: unknown[][]
}

export default new Action({
  name: 'Load related rows',
  description: 'Fetches related rows for a selected record across both SQL foreign keys and Stacks model relationships.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      await ensureOpen(connection)
      const about = runtime.pool.about(id)!
      if (about.nonSql)
        return { groups: [] }

      const tableName = String(request.get('table') ?? '').trim()
      const schemaName = typeof request.get('schema') === 'string' && String(request.get('schema')).trim()
        ? String(request.get('schema')).trim()
        : null
      const row = (request.get('row') ?? {}) as Record<string, string | null>
      if (!tableName)
        return { groups: [] }

      const catalog = rememberedCatalog(connection) ?? await readCatalogNow(connection)
      const lowerTarget = tableName.toLowerCase()
      const table = catalog.tables.find(t => t.name.toLowerCase() === lowerTarget && (!schemaName || t.schema === schemaName))
      const existingTables = new Set(catalog.tables.map(t => t.name.toLowerCase()))
      const project = projectOf(connection)
      const models = project?.path ? readProjectModels(project.path) : []
      const modelsByTable = new Map(models.map(m => [m.table.toLowerCase(), m]))
      const model = modelsByTable.get(lowerTarget)

      const queries: Array<{ label: string, kind: RelatedGroup['kind'], targetTable: string, targetSchema: string | null, targetColumn: string, value: string }> = []
      const seen = new Set<string>()

      const push = (item: typeof queries[number]) => {
        const key = `${item.targetTable.toLowerCase()}:${item.targetColumn.toLowerCase()}:${item.value}`
        if (seen.has(key))
          return
        seen.add(key)
        queries.push(item)
      }

      // 1. Outgoing SQL foreign keys
      for (const fk of table?.foreignKeys ?? []) {
        if (fk.columns.length === 1 && fk.references.length === 1) {
          const val = row[fk.columns[0]!]
          if (val !== null && val !== undefined && val !== '') {
            push({
              label: `${fk.columns[0]} -> ${fk.table}`,
              kind: 'foreign-key',
              targetTable: fk.table,
              targetSchema: fk.schema || null,
              targetColumn: fk.references[0]!,
              value: String(val),
            })
          }
        }
      }

      // 2. Incoming SQL foreign keys (child tables pointing to this table)
      for (const other of catalog.tables) {
        for (const fk of other.foreignKeys) {
          if (fk.table.toLowerCase() === tableName.toLowerCase() && fk.columns.length === 1 && fk.references.length === 1) {
            const val = row[fk.references[0]!]
            if (val !== null && val !== undefined && val !== '') {
              push({
                label: `${other.name} (${fk.columns[0]})`,
                kind: 'hasMany',
                targetTable: other.name,
                targetSchema: other.schema || null,
                targetColumn: fk.columns[0]!,
                value: String(val),
              })
            }
          }
        }
      }

      // 3. Stacks model relationships (vital on Vitess / SingleStore without physical FKs)
      if (model) {
        const pkVal = row[model.primaryKey]
        for (const rel of model.relationships) {
          if (rel.kind === 'belongsTo') {
            const fkCol = rel.foreignKey || `${rel.target.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}_id`
            const val = row[fkCol]
            if (val !== null && val !== undefined && val !== '') {
              push({
                label: `${rel.target} (model belongsTo)`,
                kind: 'belongsTo',
                targetTable: rel.targetTable,
                targetSchema: schemaName,
                targetColumn: 'id',
                value: String(val),
              })
            }
          }
          else if ((rel.kind === 'hasMany' || rel.kind === 'hasOne') && pkVal !== null && pkVal !== undefined && pkVal !== '') {
            const fkCol = rel.foreignKey || `${model.name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}_id`
            push({
              label: `${rel.target} (model ${rel.kind})`,
              kind: rel.kind,
              targetTable: rel.targetTable,
              targetSchema: schemaName,
              targetColumn: fkCol,
              value: String(pkVal),
            })
          }
        }
      }

      const groups: RelatedGroup[] = []
      for (const q of queries.slice(0, 8)) {
        const lowerRelTable = q.targetTable.toLowerCase()
        if (!existingTables.has(lowerRelTable))
          continue
        const ref = quoteTable({ schema: q.targetSchema, name: q.targetTable }, about.dialect)
        const col = quoteName(q.targetColumn, about.dialect)
        const lit = /^\d+$/.test(q.value) ? q.value : quoteValue(q.value, about.dialect)
        const sql = `SELECT * FROM ${ref} WHERE ${col} = ${lit} LIMIT 20`

        let columns: ResultColumn[] = []
        const rows: unknown[][] = []
        const masked = new Set<string>(SENSITIVE_COLUMN_NAMES)
        const relModel = modelsByTable.get(lowerRelTable)
        if (relModel) {
          for (const mc of relModel.maskedColumns)
            masked.add(mc.toLowerCase())
        }
        try {
          await runtime.pool.run(id, { lane: BROWSE, sql, limit: 20 }, (ev: RunEvent) => {
            if (ev.t === 'columns')
              columns = ev.columns
            else if (ev.t === 'rows')
              rows.push(...(masked.size ? maskRowCells(columns, ev.rows, masked).rows : ev.rows))
          })
          groups.push({
            label: q.label,
            kind: q.kind,
            targetTable: q.targetTable,
            targetColumn: q.targetColumn,
            matchValue: q.value,
            columns,
            rows,
          })
        }
        catch { /* skip broken relation cleanly */ }
      }

      return { groups }
    })
  },
})
