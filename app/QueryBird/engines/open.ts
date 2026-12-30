import type { ConnectionTarget, EngineConnection } from './types'
import { EngineFailure } from './errors'
import { openServer } from './server'
import { openSqlite } from './sqlite'

/** Opens whichever database a target names. */
export async function openEngine(target: ConnectionTarget): Promise<EngineConnection> {
  switch (target.engine) {
    case 'sqlite':
      return openSqlite(target)
    case 'mysql':
    case 'mariadb':
    case 'postgres':
      return openServer(target)
    default:
      throw new EngineFailure({ message: `QueryBird cannot open ${target.engine} yet.`, code: 'NOT_SUPPORTED' })
  }
}
