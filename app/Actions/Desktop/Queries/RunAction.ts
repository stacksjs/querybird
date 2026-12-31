import { Action } from '@stacksjs/actions'
import { stream } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, maskedColumnsForSql } from '../../../QueryBird/connections'
import { isPartiQLWrite } from '../../../QueryBird/engines/dynamodb'
import { isRedisReadCommand, parseRedisCommand } from '../../../QueryBird/engines/redis'
import { recordRunsBuffered } from '../../../QueryBird/history'
import { runtime } from '../../../QueryBird/runtime'
import { reviewScript } from '../../../QueryBird/sql/policy'

const MASK = '••••••••'

export default new Action({
  name: 'Run a query',
  description: 'Runs a script and sends its results as they come. Writes are asked about first.',
  method: 'POST',

  handle(request) {
    const id = request.getParam('id')
    const lane = `tab:${request.get('tab')}`
    return stream(async (send) => {
      const connection = findConnection(id)
      await ensureOpen(connection)
      const sql = String(request.get('sql') ?? '')
      const about = runtime.pool.about(id)!

      if (about.nonSql === 'redis') {
        const tokens = parseRedisCommand(sql.trim())
        const cmd = (tokens[0] ?? '').toUpperCase()
        if (cmd === 'KEYS')
          return send({ t: 'refused', reason: 'QueryBird refuses KEYS because it blocks Redis servers. Use SCAN instead.' })
        const isRead = isRedisReadCommand(tokens)
        if (!isRead) {
          if (connection.access_mode === 'readonly')
            return send({ t: 'refused', reason: `This Redis connection is read-only, so ${cmd || 'that command'} is not allowed.` })
          if (connection.access_mode === 'confirm' && request.get('confirmed') !== true)
            return send({ t: 'ask', writes: [{ sql: sql.trim(), kind: 'write', withoutWhere: false }] })
        }
      }
      else if (about.nonSql === 'dynamodb') {
        if (isPartiQLWrite(sql)) {
          if (connection.access_mode === 'readonly')
            return send({ t: 'refused', reason: 'This DynamoDB connection is read-only, so writes are refused.' })
          if (connection.access_mode === 'confirm' && request.get('confirmed') !== true)
            return send({ t: 'ask', writes: [{ sql: sql.trim(), kind: 'write', withoutWhere: false }] })
        }
      }
      else {
        const review = reviewScript(sql, about.dialect, connection.access_mode)
        if (review.verdict === 'refuse')
          return send({ t: 'refused', reason: review.reason })
        if (review.verdict === 'ask' && request.get('confirmed') !== true)
          return send({ t: 'ask', writes: review.writes })
      }

      const { observe, flush } = recordRunsBuffered(connection, 'editor')
      const limit = Number(request.get('limit')) || null
      const includeMasked = request.get('includeMasked') === true
      const maskedSet = includeMasked ? new Set<string>() : maskedColumnsForSql(connection, sql)
      let maskedIndexes: number[] = []

      try {
        await runtime.pool.run(id, { lane, sql, limit }, (event) => {
          if (event.t === 'statement') {
            maskedIndexes = []
            send(event)
            observe(event)
            return
          }
          if (event.t === 'columns') {
            maskedIndexes = []
            if (maskedSet.size > 0) {
              for (let idx = 0; idx < event.columns.length; idx++) {
                if (maskedSet.has(event.columns[idx]!.name.toLowerCase()))
                  maskedIndexes.push(idx)
              }
            }
            send(event)
            observe(event)
            return
          }
          if (event.t === 'rows' && maskedIndexes.length > 0) {
            const rows = event.rows
            const maskedRows = new Array(rows.length)
            for (let r = 0; r < rows.length; r++) {
              const copy = rows[r]!.slice()
              for (let k = 0; k < maskedIndexes.length; k++) {
                const idx = maskedIndexes[k]!
                if (copy[idx] !== null && copy[idx] !== undefined)
                  copy[idx] = MASK
              }
              maskedRows[r] = copy
            }
            send({ t: 'rows', rows: maskedRows })
            return
          }
          send(event)
          observe(event)
        }).catch((error) => {
          // A stopped SQLite process cannot say so itself.
          observe({ t: 'error', message: error.message, cancelled: error.detail?.cancelled, ms: 0 })
          throw error
        })
      }
      finally {
        flush()
        if (about.dialect === 'sqlite')
          runtime.pool.releaseEphemeralLane(id, lane, 60_000)
      }
    }, () => void runtime.pool.cancel(id, lane).catch(() => {}))
  },
})
