import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import StacksProject from '../../../Models/Desktop/StacksProject'
import { discoverStacksProjects } from '../../../QueryBird/stacks/discover'

export default new Action({
  name: 'List Stacks projects',
  description: 'Discovers local Stacks projects and merges with previously opened ones without exposing passwords.',
  method: 'GET',

  handle() {
    const saved = StacksProject.orderBy('name').get()
    const extraPaths = saved.map(row => row.path).filter(Boolean)
    const discovered = discoverStacksProjects({ extraPaths })
    const savedByPath = new Map(saved.map(row => [row.path, row.toJSON()]))

    return response.json({
      projects: discovered.map(item => ({
        ...item,
        // Never send plaintext .env database passwords to the renderer (Section 9).
        connections: item.connections.map(({ password, ...safe }) => ({
          ...safe,
          hasPassword: Boolean(password),
        })),
        saved: savedByPath.get(item.path) ?? null,
      })),
    })
  },
})
