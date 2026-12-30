import { Action } from '@stacksjs/actions'
import { isAbsolute } from 'node:path'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { previewImportFile } from '../../../QueryBird/engines/import'

export default new Action({
  name: 'Preview import',
  description: 'Reads column headers and sample rows from a CSV or JSON file before importing.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      findConnection(request.getParam('id'))
      const path = String(request.get('path') ?? '')
      const format = request.get('format') === 'json' ? 'json' : 'csv'
      if (!isAbsolute(path))
        throw new EngineFailure({ message: 'Choose a file to import.', code: 'INCOMPLETE' })
      return previewImportFile(path, format, { emptyAsNull: request.get('emptyAsNull') !== false })
    })
  },
})
