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
      const threadIds = threads.map(t => t.id)
      const byThread = new Map<number, Record<string, unknown>[]>()
      if (threadIds.length) {
        const allMessages = AssistantMessage.whereIn('assistant_thread_id', threadIds).orderBy('id', 'asc').get()
        for (const msg of allMessages) {
          const tid = msg.assistant_thread_id
          let list = byThread.get(tid)
          if (!list) {
            list = []
            byThread.set(tid, list)
          }
          list.push(msg.toJSON())
        }
      }
      return {
        aiAccess: connection.ai_access,
        threads: threads.map(thread => ({
          ...thread.toJSON(),
          messages: byThread.get(thread.id) ?? [],
        })),
      }
    })
  },
})
