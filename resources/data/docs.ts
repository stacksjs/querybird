import { highlightCli, highlightSql, highlightTs } from './highlight'

export const DOCS_SHORTCUTS = [
  { keys: 'Cmd+P', action: 'Open anything (tables, saved queries, commands)' },
  { keys: 'Cmd+K', action: 'Switch databases' },
  { keys: 'Cmd+N', action: 'New connection' },
  { keys: 'Cmd+O', action: 'Open a local SQLite file' },
  { keys: 'Cmd+T / Cmd+W', action: 'New query tab / Close active tab' },
  { keys: 'Cmd+Shift+W', action: 'Disconnect and return to Connections' },
  { keys: 'Cmd+1-9', action: 'Jump directly to tab 1-9 (9 = last tab)' },
  { keys: 'Cmd+Shift+[ / ]', action: 'Previous / next tab' },
  { keys: 'Cmd+Return', action: 'Run statement at cursor or selection' },
  { keys: 'Cmd+Shift+Return', action: 'Run entire SQL script' },
  { keys: 'Cmd+.', action: 'Cancel running query on the server' },
  { keys: 'Cmd+F', action: 'Filter rows on active table' },
  { keys: 'Cmd+Shift+F', action: 'Format SQL in query editor' },
  { keys: 'Cmd+S / Cmd+Shift+S', action: 'Review staged edits or save query / Save As' },
  { keys: 'Cmd+E', action: 'Explain query plan without running writes' },
  { keys: 'Cmd+R', action: 'Refresh current view and catalog' },
  { keys: 'Cmd+Y', action: 'Open query history' },
  { keys: 'Cmd+I', action: 'Toggle Row inspector pane' },
  { keys: 'Alt+Shift+B', action: 'Toggle sidebar' },
  { keys: 'Cmd+,', action: 'Open Settings (General, SSH, AI, MCP, License)' },
  { keys: 'F6', action: 'Cycle keyboard focus across window landmarks' },
] as const

export const DOCS_SAFETY_RULES = [
  '1. Staged edits are reviewed as exact SQL and applied in a single transaction. Every UPDATE/DELETE matches the key and original values, rolling back cleanly if affected !== 1.',
  '2. Tables with no primary or non-null unique key stay read-only in the grid.',
  '3. Sharded engines (Vitess, SingleStore) display an explicit partial-transaction warning before applying.',
  '4. Per-connection access modes: Read only, Ask before writing, and Full. Production connections start read-only.',
  '5. Read-only mode is enforced at the database session layer where supported (e.g. default_transaction_read_only = on, TRANSACTION READ ONLY, SQLite query_only), plus a SQL policy layer.',
  '6. AI, MCP, and model code share the same safety path. Every AI/MCP write requires explicit human approval in QueryBird.',
  '7. UPDATE or DELETE without a WHERE clause always pauses for confirmation, even in Full mode.',
  '8. 64-bit integers, arbitrary-precision decimals, timestamps, and binary blobs are transmitted and rendered without JS float rounding.',
  '9. AI assistants default to Structure only (zero row data leaves your computer). Row sampling is opt-in per connection.',
  '10. Columns marked hidden, sensitive, or encrypted stay masked across grids, query results, exports, AI, and MCP until explicitly revealed.',
] as const

export const DOCS_CLI_DEEP_LINK_HTML: string = highlightCli(
  'buddy db:open orders\nopen "querybird://open?project=/path/to/app&table=orders"',
)

export const DOCS_MCP_EXAMPLE_HTML: string = highlightSql(
  '-- POST http://127.0.0.1:<port>/api/desktop/mcp\n-- Header: Authorization: Bearer qb_mcp_<token>\n-- Tools: list_connections, describe_schema, run_read_query, run_write_query',
)

export const STACKS_MODEL_DEMO_HTML: string = highlightTs(`export default defineModel({
  name: 'Order',
  belongsTo: ['Customer'],
  hasMany: ['OrderItem'],
  states: {
    status: {
      initial: 'draft',
      transitions: {
        draft: ['paid', 'cancelled'],
        paid: ['shipped', 'refunded'],
      },
    },
  },
  traits: { useSoftDeletes: true, useAudit: true },
  attributes: {
    paymentToken: { hidden: true, sensitive: true, encrypted: true },
  },
})`)

export const STACKS_CAPABILITIES = [
  { declared: 'Relations (belongsTo, hasMany, polymorphic, pivots)', behavior: 'Follow related rows in one click and render solid model lines in the Schema Diagram.' },
  { declared: 'Validation rules & states', behavior: 'Only legal next state values are offered; Model mode runs Model.update() in tinker.' },
  { declared: 'hidden, sensitive, encrypted', behavior: 'Masked automatically in grids, exports, AI prompts, and MCP tool responses.' },
  { declared: 'Framework & trait tables', behavior: 'Grouped apart from your app tables in the sidebar, with dedicated Migrations, Queue, Slow queries, and Audit views.' },
  { declared: 'buddy db:open & model files', behavior: 'Jump from CLI to QueryBird or click Open Model from any table right into your editor.' },
  { declared: 'Copy as Stacks code', behavior: 'Convert SQL queries directly into Stacks Model or db builder calls.' },
] as const
