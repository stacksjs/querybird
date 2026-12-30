import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { discoverCloudTargets } from '../../../QueryBird/stacks/project-ops'

export default new Action({
  name: 'Discover project cloud targets',
  description: 'Lists deployed servers declared by a Stacks project so QueryBird can reach them over SSH.',
  method: 'GET',

  handle(request) {
    return answer(async () => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        return { targets: [] }

      return { targets: await discoverCloudTargets(project.path) }
    })
  },
})
