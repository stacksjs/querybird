import { Action } from '@stacksjs/actions'
import { transaction } from '@stacksjs/orm'
import Connection from '../../../Models/Desktop/Connection'
import { answer } from '../../../QueryBird/answer'

export default new Action({
  name: 'Reorder connections',
  description: 'Persists custom connection ordering in the sidebar and home list.',
  method: 'POST',

  handle(request) {
    return answer(() => {
      const order = request.get('order')
      if (Array.isArray(order) && order.length) {
        transaction(() => {
          order.forEach((uuid, index) => {
            if (typeof uuid === 'string' && uuid)
              Connection.where('uuid', uuid).update({ position: index } as never)
          })
        })
      }
      return { ok: true }
    })
  },
})
