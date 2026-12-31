import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { findConnection, projectOf } from '../../../QueryBird/connections'
import { resolveProjectModelIcons } from '../../../QueryBird/stacks/icons'
import { readProjectModels } from '../../../QueryBird/stacks/models'

export default new Action({
  name: 'Project models',
  description: 'Returns parsed Stacks model metadata, table categories, and resolved sidebar icons for a connection.',
  method: 'GET',

  handle(request) {
    return answer(() => {
      const connection = findConnection(request.getParam('id'))
      const project = projectOf(connection)
      if (!project?.path)
        return { project: null, models: [], categories: {}, icons: {}, iconCss: '' }

      const models = readProjectModels(project.path)
      const categories: Record<string, string> = {}
      const sections: Record<string, string> = {}
      for (const model of models) {
        categories[model.table.toLowerCase()] = model.category
        if (model.dashboardSection)
          sections[model.table.toLowerCase()] = model.dashboardSection
      }
      const { icons, iconCss } = resolveProjectModelIcons(models, project.path)

      return {
        project: project.toJSON(),
        models,
        categories,
        sections,
        icons,
        iconCss,
      }
    })
  },
})
