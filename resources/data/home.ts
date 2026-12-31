import { formatPlanPrice, PLANS } from '../../app/Billing/plans'
import { escapeHtml, highlightCli, highlightSql, highlightTs } from './highlight'

export interface HeroWindowCue {
  delayMs: number
  kind: 'info' | 'row' | 'error' | 'ok' | 'sql'
  text: string
  typed?: boolean
}

export interface HeroModelLine {
  line: number
  code: string
  highlightAtMs?: number
  tone?: 'accent' | 'danger' | 'ok'
}

/**
 * One 8-second synchronized story across the QueryBird window (<= 44 chars/line)
 * and the Order.ts model pane beside it (<= 28 chars/line).
 */
export const HERO_WINDOW_CUES: readonly HeroWindowCue[] = [
  { delayMs: 0, kind: 'info', text: 'Open project: shop (6 tables, 4 models)' },
  { delayMs: 0, kind: 'row', text: '#1042  Ada ->  paid    $120.00' },
  { delayMs: 0, kind: 'row', text: '#1043  Grace   draft   $80.00' },
  { delayMs: 700, kind: 'info', text: 'Follow customer_id -> customers #1' },
  { delayMs: 1500, kind: 'info', text: 'Edit #1042 status: paid -> draft', typed: true },
  { delayMs: 2300, kind: 'error', text: 'Refused: paid cannot move to draft.' },
  { delayMs: 3100, kind: 'info', text: 'Edit #1042 status: paid -> shipped', typed: true },
  { delayMs: 3900, kind: 'sql', text: 'UPDATE orders SET status=\'shipped\'' },
  { delayMs: 4700, kind: 'ok', text: 'Applied: 1 row updated in 4 ms' },
] as const

export const HERO_MODEL_LINES: readonly HeroModelLine[] = [
  { line: 1, code: 'export default defineModel({' },
  { line: 2, code: '  name: \'Order\',' },
  { line: 3, code: '  belongsTo: [\'Customer\'],', highlightAtMs: 700, tone: 'accent' },
  { line: 4, code: '  states: {' },
  { line: 5, code: '    status: {' },
  { line: 6, code: '      paid: [\'shipped\'],', highlightAtMs: 2300, tone: 'danger' },
  { line: 7, code: '    },' },
  { line: 8, code: '  },' },
  { line: 9, code: '  traits: {' },
  { line: 10, code: '    useAudit: true,', highlightAtMs: 4700, tone: 'ok' },
  { line: 11, code: '  },' },
  { line: 12, code: '})' },
] as const

export interface ExplorerTab {
  id: string
  label: string
  href: string
  headline: string
  facts: readonly [string, string, string]
  panelTitle: string
  codeKind: 'sql' | 'ts' | 'cli'
  code: string
}

export const EXPLORER_TABS: readonly ExplorerTab[] = [
  {
    id: 'browse',
    label: 'Browse',
    href: '/features/browse',
    headline: 'Fast paged grids with exact values, stacked filters, and foreign-key jumps.',
    facts: [
      '300 rows per page, sorted and filtered in the database',
      '64-bit integers, decimals, dates, and binary arrive exact',
      'Hidden, sensitive, and encrypted columns stay masked until revealed',
    ],
    panelTitle: 'shop / orders',
    codeKind: 'sql',
    code: `SELECT id, customer_id, status, total_cents\nFROM "orders"\nWHERE "status" = 'paid'\nORDER BY "id" DESC\nLIMIT 300;`,
  },
  {
    id: 'edit',
    label: 'Edit',
    href: '/features/edit',
    headline: 'Stage edits, review exact SQL, apply in one transaction, or edit through your Stacks model.',
    facts: [
      'Every UPDATE matches the primary key and original values',
      'Conflict on any row rolls the entire batch back',
      'Switch to Model mode to run validation, states, and audit hooks',
    ],
    panelTitle: 'Review changes',
    codeKind: 'sql',
    code: `BEGIN;\nUPDATE "orders"\nSET "status" = 'shipped'\nWHERE "id" = 1042 AND "status" = 'paid';\nCOMMIT;`,
  },
  {
    id: 'query',
    label: 'Query',
    href: '/features/query',
    headline: 'Schema-aware SQL completion, query plans, formatting, and one-click Stacks code conversion.',
    facts: [
      'Run the statement at the cursor or an entire multi-statement script',
      'Stop runaway queries on the server with pg_cancel_backend or KILL QUERY',
      'Copy any query as Stacks Model or db builder code',
    ],
    panelTitle: 'Copy as Stacks code',
    codeKind: 'ts',
    code: `const rows = Order\n  .select(['id', 'status', 'total_cents'])\n  .where('status', '=', 'paid')\n  .orderBy('id', 'desc')\n  .limit(20)\n  .get()`,
  },
  {
    id: 'migrations',
    label: 'Migrations',
    href: '/stacks',
    headline: 'See pending, applied, and stranded migrations, and turn column edits into generated migrations.',
    facts: [
      'App, trait, and framework tables grouped apart in the sidebar',
      'Structure edits preview the model attribute diff beside SQL DDL',
      'Inspect Queue, Slow queries, and Audit timelines in dedicated tabs',
    ],
    panelTitle: 'Order.ts -> migration',
    codeKind: 'cli',
    code: `buddy db:open orders\nbuddy model:list --json --full\nbuddy migrate:status --json`,
  },
  {
    id: 'servers',
    label: 'Servers',
    href: '/features/servers',
    headline: 'SSH tunnels, read-only production defaults, live process lists, and database users.',
    facts: [
      'Production servers start read-only until you explicitly unlock writes',
      'Passwords and SSH passphrases live in your OS keychain, never in SQLite',
      'Discovers deployed Stacks cloud targets with one click',
    ],
    panelTitle: 'Production guard',
    codeKind: 'sql',
    code: `-- Session locked before every statement:\nSET default_transaction_read_only = on;\n-- Active queries inspected via pg_stat_activity`,
  },
] as const

export interface WorkflowStep {
  id: string
  title: string
  command: string
  stageTitle: string
  lines: readonly string[]
}

export const WORKFLOW_STEPS: readonly WorkflowStep[] = [
  {
    id: 'step-open',
    title: 'Open a Stacks project in one click',
    command: 'buddy db:open orders',
    stageTitle: 'Discovery',
    lines: [
      'Found project: shop (Stacks 0.76)',
      'Loaded 4 models from app/Models',
      'Opened database/shop.sqlite (local, confirm writes)',
    ],
  },
  {
    id: 'step-relation',
    title: 'Follow a model relation across tables',
    command: 'Order.belongsTo -> Customer (#1)',
    stageTitle: 'Relation jump',
    lines: [
      'orders.customer_id = 1',
      'Opened customers where id = 1',
      '1 row loaded in 2 ms',
    ],
  },
  {
    id: 'step-model',
    title: 'Edit through the model so rules run',
    command: 'Order.find(1042).update({ status: "shipped" })',
    stageTitle: 'Tinker session',
    lines: [
      'Validated state transition: paid -> shipped',
      'Recorded audit entry in model_audits',
      'Updated 1 row in 4 ms',
    ],
  },
  {
    id: 'step-column',
    title: 'Propose a column and preview the model diff',
    command: 'ALTER TABLE "orders" ADD COLUMN "tracking_code" TEXT',
    stageTitle: 'Structure -> Model',
    lines: [
      'Model file: app/Models/Order.ts',
      '+ trackingCode: { required: false, fillable: true }',
      'Ready to run buddy generate:migrations',
    ],
  },
  {
    id: 'step-migrate',
    title: 'Review pending migrations before applying',
    command: 'buddy migrate --pretend',
    stageTitle: 'Migrations',
    lines: [
      'Applied: 12 migrations',
      'Pending: 0013-alter-orders-columns.sql',
      'Drift: none detected',
    ],
  },
  {
    id: 'step-prod',
    title: 'Inspect production over SSH, read-only first',
    command: 'buddy cloud:targets --json',
    stageTitle: 'Production safety',
    lines: [
      'SSH tunnel active: 127.0.0.1:54321 -> prod-db:5432',
      'Mode: Read-only (session enforced by PostgreSQL)',
      'Sensitive columns masked: payment_token',
    ],
  },
] as const

export interface PillarItem {
  icon: string
  title: string
  summary: string
}

export const PILLARS: readonly PillarItem[] = [
  { icon: 'i-hugeicons-checkmark-badge-01', title: 'Review before write', summary: 'Every staged edit is shown as SQL and applied in one transaction.' },
  { icon: 'i-hugeicons-square-lock-02', title: 'Read-only production', summary: 'Production connections start read-only, enforced by the database session.' },
  { icon: 'i-hugeicons-view-off', title: 'Masked columns', summary: 'Hidden, sensitive, and encrypted attributes stay masked across grids, AI, and MCP.' },
  { icon: 'i-hugeicons-hashtag', title: 'Exact values', summary: '64-bit integers, long decimals, time zones, and binary arrive without rounding.' },
  { icon: 'i-hugeicons-layout-table-01', title: 'No local limits', summary: 'Unlimited tabs, windows, saved queries, and filters on local databases.' },
  { icon: 'i-hugeicons-key-01', title: 'Keychain passwords', summary: 'Credentials and API keys live in your OS keychain, never in SQLite or logs.' },
  { icon: 'i-hugeicons-ai-chat-02', title: 'Your own AI key', summary: 'Schema-only by default with Anthropic, OpenAI, or Ollama. Every write needs a click.' },
  { icon: 'i-hugeicons-plug-socket', title: 'Opt-in MCP server', summary: 'Local JSON-RPC server with SHA-256 hashed tokens and per-connection scopes.' },
] as const

export interface FaqItem {
  question: string
  answer: string
}

export const HOME_FAQS: readonly FaqItem[] = [
  {
    question: 'What is free in QueryBird?',
    answer: 'All local databases on your computer are free forever, with no tab, window, filter, or saved-query limits.',
  },
  {
    question: 'Do I need Stacks to use QueryBird?',
    answer: 'No. QueryBird works with any SQLite, MySQL, MariaDB, PostgreSQL, SingleStore, Vitess, Turso, DynamoDB, or Redis database. Stacks projects simply unlock model metadata, relations, and migration previews.',
  },
  {
    question: 'Which databases are supported?',
    answer: 'SQLite, MySQL, MariaDB, PostgreSQL, SingleStore, Vitess, Turso/libSQL, DynamoDB, and Redis.',
  },
  {
    question: 'Where are my passwords kept?',
    answer: 'Database passwords, SSH passphrases, AI keys, and license keys are stored in your operating system keychain, never in QueryBird tables, logs, or URLs.',
  },
  {
    question: 'Does the AI assistant see my row data?',
    answer: 'No by default. Connections default to Structure only, sending table and column metadata with zero row data. Columns marked hidden, sensitive, or encrypted remain masked even if you opt into row access.',
  },
  {
    question: 'Can I move over from TablePlus?',
    answer: 'Yes. Paste any database URL or .env block into New Connection, drop a SQLite file directly on the window, or open your local Stacks projects in one click.',
  },
] as const

export const PLATFORMS = [
  { name: 'macOS', state: 'Available (Apple Silicon)', icon: 'i-hugeicons-apple' },
  { name: 'Windows', state: 'Beta (x64)', icon: 'i-hugeicons-computer' },
  { name: 'Linux', state: 'Beta (x64)', icon: 'i-hugeicons-terminal' },
] as const

export const COMPARISON_LINKS = [
  { name: 'TablePlus', href: '/compare/tableplus' },
  { name: 'DataGrip', href: '/compare/datagrip' },
  { name: 'DBeaver', href: '/compare/dbeaver' },
  { name: 'Beekeeper Studio', href: '/compare/beekeeper-studio' },
] as const

export const PRICING_CARDS = PLANS.map(plan => ({
  id: plan.id,
  name: plan.name,
  price: formatPlanPrice(plan.priceCents),
  priceCents: plan.priceCents,
  interval: plan.interval,
  summary: plan.summary,
  features: plan.features,
  ctaLabel: plan.priceCents === 0 ? 'Download Free' : plan.id === 'lifetime' ? 'Buy Lifetime' : 'Buy Pro',
}))

/** Pre-highlighted static hero & explorer markup computed once at module load for sub-millisecond SSR. */
export const HERO_WINDOW_RENDERED = HERO_WINDOW_CUES.map(cue => ({
  ...cue,
  chars: cue.text.length,
  durMs: cue.typed ? 560 : 280,
  html: cue.kind === 'sql' ? highlightSql(cue.text) : escapeHtml(cue.text),
}))

export const HERO_MODEL_RENDERED = HERO_MODEL_LINES.map(row => ({
  ...row,
  html: highlightTs(row.code),
}))

export const EXPLORER_RENDERED = EXPLORER_TABS.map(tab => ({
  ...tab,
  html: tab.codeKind === 'sql' ? highlightSql(tab.code) : tab.codeKind === 'ts' ? highlightTs(tab.code) : highlightCli(tab.code),
}))

export const HERO_SNIPPET_HTML = highlightCli('buddy db:open orders')
