import { highlightCli, highlightSql, highlightTs } from './highlight'

export interface FeatureDetail {
  slug: string
  name: string
  icon: string
  headline: string
  summary: string
  sampleTitle: string
  sampleCodeKind: 'sql' | 'ts' | 'cli'
  sampleCode: string
  sections: readonly { title: string, body: string }[]
  limits: readonly string[]
  related: readonly string[]
}

export const FEATURES: readonly FeatureDetail[] = [
  {
    slug: 'browse',
    name: 'Browse',
    icon: 'i-hugeicons-layout-table-01',
    headline: 'Paged grids that keep every digit and follow every relation.',
    summary: 'Open SQLite, MySQL, PostgreSQL, or Redis without loading a whole table into memory or rounding 64-bit numbers.',
    sampleTitle: 'shop / orders (Sample data)',
    sampleCodeKind: 'sql',
    sampleCode: `SELECT id, customer_id, status, total_cents\nFROM "orders"\nWHERE "status" = 'paid'\nORDER BY "id" DESC\nLIMIT 300;`,
    sections: [
      { title: 'Database-backed paging and sorting', body: 'Every filter chip and column sort runs in the database engine, never just over the rows currently drawn on screen.' },
      { title: 'Exact values without rounding', body: '64-bit integers, high-precision decimals, time zones, empty strings, NULLs, and binary payloads stay exact from wire to inspector.' },
      { title: 'Sensitive data masked by default', body: 'Columns declared hidden, sensitive, or encrypted on a Stacks model appear masked across the grid, exports, AI, and MCP until you explicitly reveal them.' },
    ],
    limits: [
      'Grid pages fetch 300 rows at a time (up to 1,000 per request).',
      'Tables without a primary or unique key open read-only in the grid.',
    ],
    related: ['edit', 'query', 'stacks'],
  },
  {
    slug: 'edit',
    name: 'Edit safely',
    icon: 'i-hugeicons-pencil-edit-02',
    headline: 'Review every write as SQL, apply in one transaction, and undo cleanly.',
    summary: 'Stage row edits, deletes, inserts, and schema changes before touching the database. Conflicts roll back the entire batch.',
    sampleTitle: 'Transactional change review (Sample data)',
    sampleCodeKind: 'sql',
    sampleCode: `BEGIN;\nUPDATE "orders"\nSET "status" = 'shipped'\nWHERE "id" = 1042 AND "status" = 'paid';\nCOMMIT;`,
    sections: [
      { title: 'Optimistic conflict protection', body: 'Every UPDATE and DELETE matches both the primary key and the original column values, and must affect exactly 1 row or everything rolls back.' },
      { title: 'Raw SQL or Through the model', body: 'On Stacks projects, switch to Model mode to run Model.update() in a persistent tinker session so validation, state machines, encryption, and audit logs run.' },
      { title: 'Production guardrails', body: 'Production connections start read-only. Applying writes on production requires typing the connection name to confirm.' },
    ],
    limits: [
      'Sharded engines (Vitess and SingleStore) warn in the review drawer that multi-row transactions may apply partially across shards.',
      'Undo is available for updates, deletes, and keyed inserts while the undo window is open.',
    ],
    related: ['browse', 'stacks', 'servers'],
  },
  {
    slug: 'query',
    name: 'Query',
    icon: 'i-hugeicons-source-code',
    headline: 'Write SQL with instant completion, query plans, and one-click cancel.',
    summary: 'Run the statement at the cursor or an entire script, inspect EXPLAIN output, format SQL, and convert queries to Stacks code.',
    sampleTitle: 'Copy as Stacks code (Sample data)',
    sampleCodeKind: 'ts',
    sampleCode: `const rows = Order\n  .select(['id', 'status', 'total_cents'])\n  .where('status', '=', 'paid')\n  .orderBy('id', 'desc')\n  .limit(20)\n  .get()`,
    sections: [
      { title: 'Catalog-backed completion', body: 'Autocomplete reads the cached catalog snapshot right away so tables, columns, and aliases suggest before the connection even finishes opening.' },
      { title: 'Real server-side cancellation', body: 'Stopping a slow query cancels it on PostgreSQL via pg_cancel_backend, on MySQL via KILL QUERY on a second session, and interrupts SQLite cleanly.' },
      { title: 'Convert SQL to Stacks code', body: 'Copy any SELECT statement as Stacks Model or db builder code. Queries using CTEs or window functions fall back to db.rawQuery() with an explanation.' },
    ],
    limits: [
      'Explain requires selecting a single statement.',
      'UPDATE or DELETE without a WHERE clause always prompts before running.',
    ],
    related: ['browse', 'edit', 'ai'],
  },
  {
    slug: 'stacks',
    name: 'Stacks integration',
    icon: 'i-hugeicons-layers-01',
    headline: 'Open a Stacks project and its models, relations, and migrations come with it.',
    summary: 'QueryBird reads app/Models, groups framework tables apart, edits through tinker, and turns column changes into model diffs.',
    sampleTitle: 'Stacks CLI + Model awareness (Sample data)',
    sampleCodeKind: 'cli',
    sampleCode: `buddy db:open orders\nbuddy model:list --json --full\nbuddy migrate:status --json`,
    sections: [
      { title: 'Zero-credential project discovery', body: 'Detected local Stacks projects appear at the top of the Connections screen with one Open button.' },
      { title: 'Dedicated project screens', body: 'Inspect Pending and Applied migrations, Queue jobs and failed payloads, Slow queries from query_logs, and Audit timelines without writing ad-hoc SQL.' },
      { title: 'Structure edits become migrations', body: 'Adding a column on a model-backed table previews the TypeScript attribute change beside the expected SQL DDL and runs buddy generate:migrations.' },
    ],
    limits: [
      'Projects on older Stacks releases lose only the CLI features they lack, falling back to static model parsing and filesystem migration inspection.',
      'Model factories and seeders are always disabled on production connections.',
    ],
    related: ['edit', 'servers', 'browse'],
  },
  {
    slug: 'servers',
    name: 'Servers and safety',
    icon: 'i-hugeicons-square-lock-02',
    headline: 'SSH tunnels, keychain secrets, process lists, and session-enforced read-only.',
    summary: 'Reach staging and production servers safely with reusable SSH profiles and automatic deployed server discovery.',
    sampleTitle: 'Session-level read-only enforcement (Sample data)',
    sampleCodeKind: 'sql',
    sampleCode: `-- Applied before every query on read-only connections:\nSET default_transaction_read_only = on;\n-- Inspect active sessions via pg_stat_activity / SHOW FULL PROCESSLIST`,
    sections: [
      { title: 'Two-layer read-only protection', body: 'QueryBird blocks write SQL in the agent and also locks the database session itself on SQLite, PostgreSQL, and MySQL.' },
      { title: 'Keychain-only credentials', body: 'Database passwords, SSH passphrases, AI API keys, and license keys live in the OS keychain, never in querybird.sqlite or logs.' },
      { title: 'Live server operations', body: 'Inspect running queries, cancel stuck sessions, review database roles/users, and import CSV or JSON transactionally.' },
    ],
    limits: [
      'Server process lists and user listings are shown for server engines (PostgreSQL and MySQL/MariaDB); SQLite reports them as unsupported.',
      'SSH argument validation rejects unsafe option prefixes before spawning ssh.',
    ],
    related: ['edit', 'stacks', 'ai'],
  },
  {
    slug: 'ai',
    name: 'AI assistant and MCP',
    icon: 'i-hugeicons-ai-chat-02',
    headline: 'Schema-only AI by default and an opt-in local MCP server.',
    summary: 'Bring your own Anthropic, OpenAI, or Ollama key, or connect external coding agents with SHA-256 hashed MCP tokens.',
    sampleTitle: 'Opt-in local MCP JSON-RPC (Sample data)',
    sampleCodeKind: 'ts',
    sampleCode: `// POST /api/desktop/mcp  (Authorization: Bearer qb_mcp_...)\n// Tools: list_connections, describe_schema, run_read_query, run_write_query\n// Sensitive columns stay masked across every response.`,
    sections: [
      { title: 'Structure only by default', body: 'Every connection defaults to Structure only, so zero row values leave your machine unless you opt in per connection.' },
      { title: 'Every write needs a click', body: 'Assistant-generated write SQL is flagged with an explicit approval step, and read-only MCP tokens refuse writes on the agent.' },
      { title: 'Audit trail for agents', body: 'Every query executed through an MCP token is logged in query history tied to that token so you can see exactly what an agent ran.' },
    ],
    limits: [
      'MCP access defaults to Off on every connection until enabled explicitly.',
      'Plaintext MCP tokens are shown once at creation; only their SHA-256 hash is stored.',
    ],
    related: ['query', 'servers', 'stacks'],
  },
] as const

const FEATURE_BY_SLUG = new Map<string, FeatureDetail>(FEATURES.map(item => [item.slug, item]))

const FEATURE_SAMPLE_HTML = new Map<string, string>(FEATURES.map(item => [
  item.slug,
  item.sampleCodeKind === 'sql'
    ? highlightSql(item.sampleCode)
    : item.sampleCodeKind === 'ts'
      ? highlightTs(item.sampleCode)
      : highlightCli(item.sampleCode),
]))

export const featureBySlug = (slug: string): FeatureDetail | undefined =>
  FEATURE_BY_SLUG.get(slug)

export const featureSampleHtml = (slug: string): string =>
  FEATURE_SAMPLE_HTML.get(slug) ?? ''
