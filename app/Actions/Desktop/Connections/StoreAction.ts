import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'
import Connection from '../../../Models/Desktop/Connection'
import { environmentOf, startingAccessMode } from '../../../QueryBird/connection'

export default new Action({
  name: 'Save connection',
  description: 'Adds a connection. Its password goes to the keychain, never here.',
  method: 'POST',
  model: 'Connection',

  handle(request) {
    const environment = environmentOf(request.get('environment'))
    const connection = Connection.create({
      name: request.get('name'),
      engine: request.get('engine'),
      filePath: request.get('filePath'),
      host: request.get('host'),
      port: request.get('port'),
      username: request.get('username'),
      database: request.get('database'),
      environment,
      accessMode: startingAccessMode(environment),
    })
    return response.json({ connection: connection.toJSON() }, 201)
  },
})
