import { Action } from '@stacksjs/actions'
import QueryRun from '../../../Models/Desktop/QueryRun'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'

export default new Action({
  name: 'Query history',
  description: 'What ran on a connection, newest first.',
  method: 'GET',

  handle(request) {
    return answer(() => {
      const search = String(request.get('search') ?? '').trim()
      const runs = QueryRun.where('connection_id', findConnection(request.getParam('id')).id)
      if (search)
        runs.where('body', 'like', `%${search}%`)
      const found = runs.orderByDesc('id').limit(200).get().map(row => row.toJSON())
      const needle = search.toLowerCase()
      return { runs: /[%_]/.test(search) ? found.filter(row => String(row.body ?? '').toLowerCase().includes(needle)) : found }
    })
  },
})
