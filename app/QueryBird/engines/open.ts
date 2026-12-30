import type { ConnectionTarget, EngineConnection } from './types'
import { openDynamoDB } from './dynamodb'
import { EngineFailure } from './errors'
import { openRedis } from './redis'
import { openServer } from './server'
import { openSqlite } from './sqlite'
import { openTurso } from './turso'

/** Opens whichever database a target names. */
export async function openEngine(target: ConnectionTarget): Promise<EngineConnection> {
  switch (target.engine) {
    case 'sqlite':
      return openSqlite(target)
    case 'mysql':
    case 'mariadb':
    case 'postgres':
    case 'singlestore':
    case 'vitess':
      return openServer(target)
    case 'turso':
      return openTurso(target)
    case 'dynamodb':
      return openDynamoDB(target)
    case 'redis':
      return openRedis(target)
    default:
      throw new EngineFailure({ message: `QueryBird cannot open ${target.engine} yet.`, code: 'NOT_SUPPORTED' })
  }
}
