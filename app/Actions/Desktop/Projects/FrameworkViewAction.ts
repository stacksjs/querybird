import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { rememberedCatalog } from '../../../QueryBird/catalog'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'

const EMPTY_RESULT = { exists: false, columns: [] as string[], rows: [] as Record<string, unknown>[] }

async function safeQueryRows(
  id: string,
  tableName: string,
  sql: string,
  knownTables: ReadonlySet<string> | null,
): Promise<{ exists: boolean, columns: string[], rows: Record<string, unknown>[] }> {
  if (knownTables && !knownTables.has(tableName))
    return EMPTY_RESULT
  const columns: string[] = []
  const rows: Record<string, unknown>[] = []
  let failed = false
  await runtime.pool.run(id, { lane: BROWSE, sql, limit: 200 }, (event) => {
    if (event.t === 'columns')
      columns.push(...event.columns.map(c => c.name))
    else if (event.t === 'rows') {
      for (const row of event.rows) {
        const obj: Record<string, unknown> = {}
        for (let i = 0; i < columns.length; i++) {
          const val = row[i]
          obj[columns[i]!] = val && typeof val === 'object' && 'text' in val ? val.text : val
        }
        rows.push(obj)
      }
    }
    else if (event.t === 'error')
      failed = true
  })
  return { exists: !failed, columns, rows }
}

export default new Action({
  name: 'Framework table view',
  description: 'Reads structured Queue, Slow Queries or Audit views from Stacks framework tables.',
  method: 'GET',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const kind = request.getParam('kind')
      const connection = findConnection(id)
      await ensureOpen(connection)
      const catalog = rememberedCatalog(connection)
      const knownTables = catalog ? new Set(catalog.tables.map(t => t.name.toLowerCase())) : null

      if (kind === 'queue') {
        const jobs = await safeQueryRows(id, 'jobs', 'SELECT * FROM jobs ORDER BY id DESC LIMIT 100', knownTables)
        const failed = await safeQueryRows(id, 'failed_jobs', 'SELECT * FROM failed_jobs ORDER BY id DESC LIMIT 100', knownTables)
        const batches = await safeQueryRows(id, 'job_batches', 'SELECT * FROM job_batches ORDER BY created_at DESC LIMIT 50', knownTables)
        const batchesFallback = (batches.exists || (knownTables && !knownTables.has('job_batches')))
          ? batches
          : await safeQueryRows(id, 'job_batches', 'SELECT * FROM job_batches LIMIT 50', knownTables)
        return { kind, jobs: jobs.rows, failedJobs: failed.rows, batches: batchesFallback.rows, available: jobs.exists || failed.exists || batchesFallback.exists }
      }

      if (kind === 'slow-queries') {
        const logs = await safeQueryRows(id, 'query_logs', 'SELECT * FROM query_logs ORDER BY id DESC LIMIT 200', knownTables)
        return { kind, entries: logs.rows, available: logs.exists }
      }

      if (kind === 'audit') {
        const audits = await safeQueryRows(id, 'model_audits', 'SELECT * FROM model_audits ORDER BY id DESC LIMIT 200', knownTables)
        const activities = await safeQueryRows(id, 'activities', 'SELECT * FROM activities ORDER BY id DESC LIMIT 200', knownTables)
        return { kind, audits: audits.rows, activities: activities.rows, available: audits.exists || activities.exists }
      }

      throw new EngineFailure({ message: `Unknown framework view "${kind}".`, code: 'UNKNOWN_VIEW' })
    })
  },
})
