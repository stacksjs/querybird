import { route } from '@stacksjs/router'

/**
 * The desktop app's own API, served by its agent on this computer only and
 * never by the website (see `app/Routes.ts`). Mounted under `/api/desktop`.
 */
route.get('/connections', 'Actions/Desktop/Connections/IndexAction')
route.post('/connections', 'Actions/Desktop/Connections/StoreAction')
