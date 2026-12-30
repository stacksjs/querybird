import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { readProjectModels } from '../../../QueryBird/stacks/models'

export default new Action({
  name: 'Project models',
  description: 'Returns parsed Stacks model metadata and table categories for a connection.',
  method: 'GET',

  handle(request) {
    return answer(() => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        return { project: null, models: [], categories: {} }

      const models = readProjectModels(project.path)
      const categories: Record<string, string> = {}
      for (const model of models)
        categories[model.table.toLowerCase()] = model.category

      return {
        project: project.toJSON(),
        models,
        categories,
      }
    })
  },
})
