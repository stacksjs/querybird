import { Action } from '@stacksjs/actions'
import AssistantMessage from '../../../Models/Desktop/AssistantMessage'
import AssistantThread from '../../../Models/Desktop/AssistantThread'
import { answer } from '../../../QueryBird/answer'
import { findConnection } from '../../../QueryBird/connections'

export default new Action({
  name: 'Assistant threads',
  description: 'Lists assistant conversation threads and messages for a connection.',
  method: 'GET',

  handle(request) {
    return answer(() => {
      const connection = findConnection(request.getParam('id'))
      const threads = AssistantThread.where('connection_id', connection.id).orderBy('id', 'desc').get()
      return {
        aiAccess: connection.ai_access,
        threads: threads.map(thread => ({
          ...thread.toJSON(),
          messages: AssistantMessage.where('assistant_thread_id', thread.id).orderBy('id', 'asc').get().map(m => m.toJSON()),
        })),
      }
    })
  },
})
