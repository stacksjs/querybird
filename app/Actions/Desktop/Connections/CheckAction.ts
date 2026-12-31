import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf, targetOf } from '../../../QueryBird/connections'
import { BROWSE } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { readProjectModels } from '../../../QueryBird/stacks/models'

export interface ConnectionHealthResult {
  ok: boolean
  uuid: string
  name: string
  engine: string
  latencyMs: number
  version?: string
  encrypted?: boolean | null
  tableCount?: number
  viewCount?: number
  totalRows?: number
  integrity?: string | null
  modelCount?: number
  missingModelTables?: string[]
  issues: string[]
  error?: string
  checkedAt: string
}

export default new Action({
  name: 'Check connection health',
  description: 'Runs a safe read-only connectivity, catalog, integrity, and Stacks schema check on a saved connection.',
  method: 'POST',

  handle(request) {
    return answer(async (): Promise<ConnectionHealthResult> => {
      const connection = findConnection(request.getParam('id'))
      const started = performance.now()
      const checkedAt = new Date().toISOString()
      const existingAbout = runtime.pool.about(connection.uuid)
      const alreadyOpen = existingAbout !== undefined
      const checkId = alreadyOpen ? connection.uuid : `check:${connection.uuid}:${crypto.randomUUID()}`
      const issues: string[] = []

      let usedHealthLane = false
      try {
        const about = existingAbout ?? await (async () => {
          const target = await targetOf(connection, { tunnelId: checkId })
          // Always open ephemeral health checks strictly read-only at the engine level.
          return await runtime.pool.open(checkId, { ...target, readonly: true })
        })()

        const catalog = await runtime.pool.request(checkId, BROWSE, 'catalog', {})
        const tables = catalog.tables ?? []
        let tableCount = 0
        let viewCount = 0
        let totalRows = 0
        const presentTables = new Set<string>()

        for (const t of tables) {
          presentTables.add(t.name.toLowerCase())
          if (t.kind === 'view' || t.kind === 'materialized-view')
            viewCount++
          else
            tableCount++
          if (typeof t.rows === 'number' && Number.isFinite(t.rows) && t.rows > 0)
            totalRows += t.rows
        }

        if (tableCount === 0 && viewCount === 0 && connection.engine !== 'redis')
          issues.push('No tables found yet')

        let integrity: string | null = null
        if (connection.engine === 'sqlite') {
          usedHealthLane = true
          try {
            let checkVal: string | null = null
            await runtime.pool.run(checkId, { lane: 'tab:health', sql: 'PRAGMA quick_check(1)', limit: 1 }, (event) => {
              if (event.t === 'rows' && event.rows.length > 0) {
                const first = event.rows[0]?.[0]
                if (typeof first === 'string')
                  checkVal = first
              }
            })
            integrity = checkVal ?? 'ok'
            if (integrity.toLowerCase() !== 'ok')
              issues.push(`SQLite integrity: ${integrity}`)
          }
          catch {
            integrity = null
          }
        }

        const project = projectOf(connection)
        let modelCount: number | undefined
        let missingModelTables: string[] | undefined
        if (project?.path) {
          const models = readProjectModels(project.path).filter(m => m.source === 'app')
          modelCount = models.length
          missingModelTables = models
            .filter(m => !presentTables.has(m.table.toLowerCase()))
            .map(m => m.table)
          if (missingModelTables.length > 0)
            issues.push(`${missingModelTables.length} model table(s) not migrated`)
        }

        return {
          ok: true,
          uuid: connection.uuid,
          name: connection.name,
          engine: connection.engine,
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
          version: about.version,
          encrypted: about.encrypted,
          tableCount,
          viewCount,
          totalRows,
          integrity,
          ...(modelCount !== undefined ? { modelCount } : {}),
          ...(missingModelTables !== undefined ? { missingModelTables } : {}),
          issues,
          checkedAt,
        }
      }
      catch (error) {
        return {
          ok: false,
          uuid: connection.uuid,
          name: connection.name,
          engine: connection.engine,
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
          issues: [(error as Error).message || 'Connection check failed'],
          error: (error as Error).message || 'Connection check failed',
          checkedAt,
        }
      }
      finally {
        if (!alreadyOpen) {
          runtime.pool.close(checkId)
          runtime.ssh.close(checkId)
        }
        else if (usedHealthLane) {
          await runtime.pool.closeLane(checkId, 'tab:health').catch(() => {})
        }
      }
    })
  },
})
