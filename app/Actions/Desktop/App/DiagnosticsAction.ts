import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { buildSanitizedDiagnostics } from '../../../QueryBird/diagnostics'

export default new Action({
  name: 'Export sanitized diagnostics',
  description: 'Returns redacted app, runtime, engine, and error-code diagnostics with zero secrets, paths, or row data.',
  method: 'GET',

  handle() {
    return answer(async () => ({ diagnostics: await buildSanitizedDiagnostics() }))
  },
})
