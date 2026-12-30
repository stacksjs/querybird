import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { runtime } from '../../../QueryBird/runtime'

export default new Action({
  name: 'A whole value',
  description: 'The rest of a value that was shortened for the grid, or nothing when newer results have replaced it.',
  method: 'GET',

  handle(request) {
    return answer(async () => ({ value: await runtime.pool.request(request.getParam('id'), String(request.get('lane')), 'value', { ref: String(request.get('ref')) }) }))
  },
})
