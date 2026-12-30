import { writeFileSync } from 'node:fs'
import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { ensureOpen, findConnection, projectOf } from '../../../QueryBird/connections'
import { EngineFailure } from '../../../QueryBird/engines/errors'
import { assertLocalProjectConnection, assertWriteAllowed } from '../../../QueryBird/guard'
import { runtime } from '../../../QueryBird/runtime'
import { structureSql } from '../../../QueryBird/sql/structure'
import { invalidateDiscoveryCache } from '../../../QueryBird/stacks/discover'
import { invalidateProjectModelsCache, readProjectModels } from '../../../QueryBird/stacks/models'
import { previewModelColumnAddition, runBuddyCommand } from '../../../QueryBird/stacks/project-ops'

export default new Action({
  name: 'Preview or generate model migration',
  description: 'Turns a structure column addition into a Stacks model edit and generated migration.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      const id = request.getParam('id')
      const connection = findConnection(id)
      const project = projectOf(connection)
      if (!project?.path)
        throw new EngineFailure({ message: 'This connection is not linked to a Stacks project.', code: 'NOT_STACKS_PROJECT' })

      const tableName = String(request.get('table') ?? '').trim()
      const column = request.get('column') as { name: string, type: string, nullable?: boolean, unique?: boolean, defaultValue?: string } | undefined
      if (!tableName || !column?.name || !column?.type)
        throw new EngineFailure({ message: 'Table name, column name and type are required.', code: 'INCOMPLETE' })

      const models = readProjectModels(project.path)
      const model = models.find(m => m.table.toLowerCase() === tableName.toLowerCase())
      if (!model)
        throw new EngineFailure({ message: `No Stacks model found for table "${tableName}".`, code: 'MODEL_NOT_FOUND' })

      const preview = previewModelColumnAddition(model.absoluteFile, column)
      await ensureOpen(connection)
      const dialect = runtime.pool.about(id)!.dialect
      const ddl = structureSql({
        kind: 'add-column',
        table: { schema: null, name: tableName },
        name: column.name,
        type: column.type,
        nullable: column.nullable !== false,
        defaultValue: column.defaultValue ?? null,
      }, dialect)

      const apply = Boolean(request.get('apply'))
      if (!apply)
        return { modelFile: model.file, modelName: model.name, ...preview, ddl, applied: false }

      assertLocalProjectConnection(connection, 'Generating model migrations')
      assertWriteAllowed(connection, {
        confirmed: request.get('confirmed') ?? true,
        confirmProduction: request.get('confirmProduction'),
      }, `modifying model ${model.name} and generating a migration`)

      writeFileSync(model.absoluteFile, preview.after, 'utf8')
      invalidateProjectModelsCache(project.path)
      invalidateDiscoveryCache()
      const gen = await runBuddyCommand(project.path, ['generate:migrations'], 45_000)
      return {
        modelFile: model.file,
        modelName: model.name,
        ...preview,
        ddl,
        applied: true,
        generated: { ok: gen.ok, stdout: gen.stdout, stderr: gen.stderr },
      }
    })
  },
})
