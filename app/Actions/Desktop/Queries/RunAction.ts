import { Action } from '@stacksjs/actions'
import { stream } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, maskedColumnsForSql } from '../../../QueryBird/connections'
import { isPartiQLWrite } from '../../../QueryBird/engines/dynamodb'
import { isRedisReadCommand, parseRedisCommand } from '../../../QueryBird/engines/redis'
import { recordRuns } from '../../../QueryBird/history'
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

      const record = recordRuns(connection, 'editor')
      const limit = Number(request.get('limit')) || null
      const includeMasked = request.get('includeMasked') === true
      const maskedSet = includeMasked ? new Set<string>() : maskedColumnsForSql(connection, sql)
      let maskedIndexes = new Set<number>()

      await runtime.pool.run(id, { lane, sql, limit }, (event) => {
        record(event)
        if (event.t === 'statement') {
          maskedIndexes = new Set<number>()
          send(event)
          return
        }
        if (event.t === 'columns') {
          maskedIndexes = new Set(
            event.columns
              .map((c, idx) => maskedSet.has(c.name.toLowerCase()) ? idx : -1)
              .filter(idx => idx >= 0),
          )
          send(event)
          return
        }
        if (event.t === 'rows' && maskedIndexes.size > 0) {
          send({
            t: 'rows',
            rows: event.rows.map(row => row.map((cell, idx) => (maskedIndexes.has(idx) && cell !== null) ? MASK : cell)),
          })
          return
        }
        send(event)
      }).catch((error) => {
        // A stopped SQLite process cannot say so itself.
        record({ t: 'error', message: error.message, cancelled: error.detail?.cancelled, ms: 0 })
        throw error
      })
    }, () => void runtime.pool.cancel(id, lane).catch(() => {}))
  },
})
