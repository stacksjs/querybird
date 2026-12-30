import { route } from '@stacksjs/router'

/**
 * The desktop app's own API, served by its agent on this computer only and
 * never by the website (see `app/Routes.ts`). Mounted under `/api/desktop`.
 */
route.get('/connections', 'Actions/Desktop/Connections/IndexAction')
route.post('/connections', 'Actions/Desktop/Connections/StoreAction')
route.post('/connections/test', 'Actions/Desktop/Connections/TestAction')
route.patch('/connections/{id}', 'Actions/Desktop/Connections/UpdateAction')
route.delete('/connections/{id}', 'Actions/Desktop/Connections/DestroyAction')
route.post('/connections/{id}/open', 'Actions/Desktop/Connections/OpenAction')
route.post('/connections/{id}/close', 'Actions/Desktop/Connections/CloseAction')
route.get('/connections/{id}/catalog', 'Actions/Desktop/Connections/CatalogAction')

route.get('/connections/{id}/workspace', 'Actions/Desktop/Workspaces/ShowAction')
route.put('/connections/{id}/workspace', 'Actions/Desktop/Workspaces/SaveAction')
route.put('/connections/{id}/view', 'Actions/Desktop/Workspaces/SaveViewAction')

route.post('/connections/{id}/rows', 'Actions/Desktop/Rows/PageAction')
route.post('/connections/{id}/count', 'Actions/Desktop/Rows/CountAction')
route.get('/connections/{id}/value', 'Actions/Desktop/Rows/ValueAction')

route.post('/connections/{id}/run', 'Actions/Desktop/Queries/RunAction')
route.post('/connections/{id}/explain', 'Actions/Desktop/Queries/ExplainAction')
route.post('/connections/{id}/cancel', 'Actions/Desktop/Queries/CancelAction')
route.post('/connections/{id}/release', 'Actions/Desktop/Queries/ReleaseAction')
route.post('/connections/{id}/export', 'Actions/Desktop/Queries/ExportAction')
route.get('/connections/{id}/history', 'Actions/Desktop/Queries/HistoryAction')

route.post('/connections/{id}/changes/review', 'Actions/Desktop/Changes/ReviewAction')
route.post('/connections/{id}/changes/apply', 'Actions/Desktop/Changes/ApplyAction')
route.post('/connections/{id}/changes/{changeSetId}/undo', 'Actions/Desktop/Changes/UndoAction')

route.post('/connections/{id}/structure/propose', 'Actions/Desktop/Structure/ProposeAction')
route.post('/connections/{id}/structure/apply', 'Actions/Desktop/Structure/ApplyAction')

route.post('/connections/{id}/import/preview', 'Actions/Desktop/Transfers/PreviewAction')
route.post('/connections/{id}/import', 'Actions/Desktop/Transfers/ImportAction')

route.get('/connections/{id}/processes', 'Actions/Desktop/Server/ProcessesAction')
route.post('/connections/{id}/processes/kill', 'Actions/Desktop/Server/KillProcessAction')
route.get('/connections/{id}/users', 'Actions/Desktop/Server/UsersAction')

route.get('/queries', 'Actions/Desktop/Library/IndexAction')
route.post('/queries', 'Actions/Desktop/Library/StoreAction')
route.delete('/queries/{id}', 'Actions/Desktop/Library/DestroyAction')

route.get('/preferences', 'Actions/Desktop/Preferences/ShowAction')
route.patch('/preferences', 'Actions/Desktop/Preferences/UpdateAction')
