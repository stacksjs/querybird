import type { PageRequest } from '../../../QueryBird/sql/select'
import { Action } from '@stacksjs/actions'
import { isAbsolute } from 'node:path'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { EXPORT_FORMATS } from '../../../QueryBird/engines/protocol'
import { runtime } from '../../../QueryBird/runtime'
import { browseSql } from '../../../QueryBird/sql/browse'
import { selectSql } from '../../../QueryBird/sql/select'

export default new Action({
  name: 'Export',
  description: 'Writes every row of a table or a query to a file.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      await ensureOpen(findConnection(id))
      const path = String(request.get('path') ?? '')
      const format = EXPORT_FORMATS.find(name => name === request.get('format'))
      if (!format || !isAbsolute(path))
        throw new EngineFailure({ message: 'Choose a format and a place for the file.', code: 'INCOMPLETE' })
      const page = request.get('page') as PageRequest | undefined
      const sql = page ? browseSql(dialect => selectSql(page, dialect), runtime.pool.about(id)!.dialect) : String(request.get('sql') ?? '')
      return runtime.pool.request(id, 'export', 'export', { lane: 'export', sql, format, path, ordered: Boolean(page?.key?.length), ...(page ? { table: page.table } : {}) })
    })
  },
})
