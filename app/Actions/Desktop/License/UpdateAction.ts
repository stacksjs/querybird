import { Action } from '@stacksjs/actions'
import { answer } from '../../../QueryBird/answer'
import { activateLicenseKey, deactivateLicenseKey } from '../../../QueryBird/licensing'

export default new Action({
  name: 'Activate or deactivate license',
  description: 'Activates a QueryBird Pro or Lifetime license key in the OS keychain, or deactivates this device.',
  method: 'POST',

  handle(request) {
    return answer(async () => {
      if (request.get('op') === 'deactivate')
        return { license: await deactivateLicenseKey(undefined, { notifyOnline: true }) }
      const key = String(request.get('key') ?? '')
      const signedToken = typeof request.get('signedToken') === 'string' ? String(request.get('signedToken')) : undefined
      const verifyOnline = request.get('verifyOnline') === true
      // Never accept arbitrary client-supplied verifyEndpoint URLs (SSRF prevention).
      return { license: await activateLicenseKey(key, { verifyOnline, signedToken }) }
    })
  },
})
