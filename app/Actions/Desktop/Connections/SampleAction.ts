import { Action } from '@stacksjs/actions'
import Connection from '../../../Models/Desktop/Connection'
import SavedQuery from '../../../Models/Desktop/SavedQuery'
import { answer } from '../../../QueryBird/answer'
import { saveConnection } from '../../../QueryBird/connection-form'
import { ensureSampleDatabase, SAMPLE_QUERIES } from '../../../QueryBird/sample-db'

export default new Action({
  name: 'Open sample database',
  description: 'Creates and registers a local SQLite sample storefront database for first-run exploration.',
  method: 'POST',

  handle() {
    return answer(async () => {
      const filePath = ensureSampleDatabase()
      const existing = Connection.where('file_path', filePath).first()
      const connection = existing
        ? existing.toJSON()
        : await saveConnection({
            name: 'Sample Storefront',
            engine: 'sqlite',
            filePath,
            environment: 'local',
            color: 'teal',
          })

      const existingTitles = new Set(SavedQuery.all().map(q => String(q.title ?? '').toLowerCase()))
      for (const sample of SAMPLE_QUERIES) {
        if (!existingTitles.has(sample.title.toLowerCase())) {
          SavedQuery.create({
            title: sample.title,
            body: sample.body,
            engine: 'sqlite',
            favorite: false,
          } as never)
        }
      }

      return { connection }
    })
  },
})
