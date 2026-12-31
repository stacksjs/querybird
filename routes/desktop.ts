import { route } from '@stacksjs/router'

/**
 * The desktop app's own API, served by its agent on this computer only and
 * never by the website (see `app/Routes.ts`). Mounted under `/api/desktop`.
 */
route.get('/connections', 'Actions/Desktop/Connections/IndexAction')
route.post('/connections', 'Actions/Desktop/Connections/StoreAction')
route.post('/connections/test', 'Actions/Desktop/Connections/TestAction')
route.post('/connections/reorder', 'Actions/Desktop/Connections/ReorderAction')
route.post('/connections/import-external', 'Actions/Desktop/Connections/ImportExternalAction')
route.post('/connections/sample', 'Actions/Desktop/Connections/SampleAction')
route.post('/groups', 'Actions/Desktop/Connections/GroupsAction')
route.patch('/connections/{id}', 'Actions/Desktop/Connections/UpdateAction')
route.patch('/connections/{id}/access-mode', 'Actions/Desktop/Connections/AccessModeAction')
route.delete('/connections/{id}', 'Actions/Desktop/Connections/DestroyAction')
route.post('/connections/{id}/open', 'Actions/Desktop/Connections/OpenAction')
route.post('/connections/{id}/check', 'Actions/Desktop/Connections/CheckAction')
route.post('/connections/{id}/close', 'Actions/Desktop/Connections/CloseAction')
route.get('/connections/{id}/catalog', 'Actions/Desktop/Connections/CatalogAction')
route.get('/connections/{id}/snapshots', 'Actions/Desktop/Connections/SnapshotsAction')
route.post('/connections/{id}/diff', 'Actions/Desktop/Connections/DiffAction')

route.get('/connections/{id}/workspace', 'Actions/Desktop/Workspaces/ShowAction')
route.put('/connections/{id}/workspace', 'Actions/Desktop/Workspaces/SaveAction')
route.put('/connections/{id}/view', 'Actions/Desktop/Workspaces/SaveViewAction')

route.post('/connections/{id}/rows', 'Actions/Desktop/Rows/PageAction')
route.post('/connections/{id}/rows/related', 'Actions/Desktop/Rows/RelatedAction')
route.post('/connections/{id}/rows/audit', 'Actions/Desktop/Rows/RowAuditAction')
route.post('/connections/{id}/search', 'Actions/Desktop/Rows/SearchAction')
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

route.get('/connections/{id}/transfers', 'Actions/Desktop/Transfers/IndexAction')
route.post('/connections/{id}/import/preview', 'Actions/Desktop/Transfers/PreviewAction')
route.post('/connections/{id}/import', 'Actions/Desktop/Transfers/ImportAction')
route.post('/connections/{id}/backup', 'Actions/Desktop/Transfers/BackupAction')
route.post('/connections/{id}/restore', 'Actions/Desktop/Transfers/RestoreAction')

route.get('/connections/{id}/processes', 'Actions/Desktop/Server/ProcessesAction')
route.post('/connections/{id}/processes/kill', 'Actions/Desktop/Server/KillProcessAction')
route.get('/connections/{id}/users', 'Actions/Desktop/Server/UsersAction')
route.post('/connections/{id}/sqlite/maintenance', 'Actions/Desktop/Server/SqliteMaintenanceAction')

route.get('/queries', 'Actions/Desktop/Library/IndexAction')
route.post('/queries', 'Actions/Desktop/Library/StoreAction')
route.post('/queries/folders', 'Actions/Desktop/Library/FoldersAction')
route.delete('/queries/{id}', 'Actions/Desktop/Library/DestroyAction')

route.get('/ssh', 'Actions/Desktop/Ssh/IndexAction')
route.post('/ssh', 'Actions/Desktop/Ssh/StoreAction')
route.delete('/ssh/{id}', 'Actions/Desktop/Ssh/DestroyAction')

route.get('/projects', 'Actions/Desktop/Projects/IndexAction')
route.post('/projects/sync', 'Actions/Desktop/Projects/SyncAction')
route.post('/projects/open', 'Actions/Desktop/Projects/OpenAction')
route.get('/connections/{id}/models', 'Actions/Desktop/Projects/ModelsAction')
route.get('/connections/{id}/migrations', 'Actions/Desktop/Projects/MigrationsAction')
route.post('/connections/{id}/migrations/run', 'Actions/Desktop/Projects/RunMigrationsAction')
route.post('/connections/{id}/seed', 'Actions/Desktop/Projects/SeedAction')
route.post('/connections/{id}/tinker', 'Actions/Desktop/Projects/RunModelCodeAction')
route.post('/connections/{id}/model-update', 'Actions/Desktop/Projects/ModelUpdateAction')
route.post('/connections/{id}/structure/migration', 'Actions/Desktop/Projects/CreateMigrationAction')
route.post('/connections/{id}/models/open-file', 'Actions/Desktop/Projects/OpenModelFileAction')
route.get('/connections/{id}/cloud-targets', 'Actions/Desktop/Projects/CloudTargetsAction')
route.get('/connections/{id}/framework/{kind}', 'Actions/Desktop/Projects/FrameworkViewAction')
route.post('/connections/{id}/framework/queue/retry', 'Actions/Desktop/Projects/QueueRetryAction')
route.post('/connections/{id}/to-stacks', 'Actions/Desktop/Projects/ToStacksAction')

route.post('/connections/{id}/redis/scan', 'Actions/Desktop/Engines/RedisScanAction')
route.post('/connections/{id}/redis/get', 'Actions/Desktop/Engines/RedisGetAction')
route.post('/connections/{id}/redis/write', 'Actions/Desktop/Engines/RedisWriteAction')

route.post('/connections/{id}/dynamo/query', 'Actions/Desktop/Engines/DynamoQueryAction')
route.post('/connections/{id}/dynamo/write', 'Actions/Desktop/Engines/DynamoWriteAction')

route.get('/connections/{id}/assistant/threads', 'Actions/Desktop/Assistant/ThreadsAction')
route.post('/connections/{id}/assistant/send', 'Actions/Desktop/Assistant/SendAction')
route.get('/assistant/keys', 'Actions/Desktop/Assistant/KeyStatusAction')
route.post('/assistant/key', 'Actions/Desktop/Assistant/KeyAction')

route.get('/mcp/tokens', 'Actions/Desktop/Mcp/TokensIndexAction')
route.post('/mcp/tokens', 'Actions/Desktop/Mcp/TokensStoreAction')
route.delete('/mcp/tokens/{id}', 'Actions/Desktop/Mcp/TokensRevokeAction')
route.post('/mcp', 'Actions/Desktop/Mcp/RpcAction').skipCsrf()

route.get('/license', 'Actions/Desktop/License/ShowAction')
route.post('/license', 'Actions/Desktop/License/UpdateAction')

route.get('/preferences', 'Actions/Desktop/Preferences/ShowAction')
route.patch('/preferences', 'Actions/Desktop/Preferences/UpdateAction')
route.get('/deeplink', 'Actions/Desktop/App/DeepLinkAction')
route.get('/diagnostics', 'Actions/Desktop/App/DiagnosticsAction')
