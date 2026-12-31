import process from 'node:process'

/**
 * QueryBird has two databases that never share a table.
 *
 * - `desktop`: the app's own SQLite file on someone's computer. Connections,
 *   tabs, history. Models in `app/Models/Desktop`.
 * - `site`: querybird.org. Accounts, orders, licenses. Models in
 *   `app/Models/Site`.
 *
 * `QUERYBIRD_SCHEMA` chooses one for a single command. The `desktop:*`
 * scripts in package.json set it; everything else is the site.
 */
export type Schema = 'desktop' | 'site'

export const schema: Schema = process.env.QUERYBIRD_SCHEMA === 'desktop' ? 'desktop' : 'site'

/** Every model of each database. A model missing here gets no table. */
export const schemaModels: Record<Schema, string[]> = {
  desktop: ['AssistantMessage', 'AssistantThread', 'CatalogSnapshot', 'ChangeOperation', 'ChangeSet', 'Connection', 'ConnectionGroup', 'McpToken', 'QueryFolder', 'QueryRun', 'SavedQuery', 'SshProfile', 'StacksProject', 'TableView', 'Transfer', 'Workspace', 'WorkspaceTab'],
  site: ['EngineRequest', 'LicenseActivation', 'LicenseKey', 'LicenseSeat', 'PaymentWebhookEvent', 'User'],
}
