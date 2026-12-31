export interface ChangelogEntry {
  version: string
  date: string
  title: string
  items: readonly string[]
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '0.1.3',
    date: '2026-12-30',
    title: 'Preserved Hardened Runtime entitlements, 4x lower SQLite RAM, and instant EXPLAIN',
    items: [
      'Preserved Hardened Runtime JIT entitlements on signed and notarized macOS bundles.',
      'Removed eager spare SQLite worker pre-warming and auto-reaped idle SQLite query-tab workers to cut memory footprint up to 4x.',
      'Reused the warm SQLite browse worker for EXPLAIN QUERY PLAN, reducing explain latency from ~1.2s to under 20ms.',
      'Fixed Windows CI craft-runtime archive extraction by preferring native Windows bsdtar over Git Bash GNU tar.',
    ],
  },
  {
    version: '0.1.2',
    date: '2026-12-30',
    title: 'Signed & notarized macOS release, batched grid rendering, and Pro licensing',
    items: [
      'Signed, notarized, and stapled macOS app and DMG bundles with Developer ID Application and Apple notarization.',
      'Upgraded stx to 0.2.1110 with batched DataGridView.update() rendering, live cell-range stats, and multi-row actions.',
      'Added interactive EXPLAIN plan tree, one-click sample SQLite database, sanitized diagnostics export, and draft flush on quit.',
      'Added Global Search (Cmd+Shift+G), Jump to Column (Cmd+G), Schema History & Diff, SQLite Maintenance, and TablePlus/pgpass/my.cnf/ssh connection import.',
      'Embedded Ed25519 offline license verification and connected querybird.org Stripe checkout and license portal.',
    ],
  },
  {
    version: '0.1.1',
    date: '2026-12-30',
    title: 'Native Home runtime builds across macOS, Linux, and Windows',
    items: [
      'Switched native desktop builds to the Home language runtime with zstd-compressed sidecar launchers and gzipped views.',
      'Cut app footprint by 55% on macOS (50 MB bundle) and over 75% on Linux (26 MB) and Windows (25 MB).',
      'Added framed stdio engine-worker IPC, resilient SQLite column typing, and streaming FileHandle exports across runtimes.',
      'Updated Stacks desktop build pipeline to bundle full app routes, migrations, config, and helper processes on Home.',
    ],
  },
  {
    version: '0.1.0',
    date: '2026-12-30',
    title: 'Initial public release: 8 engines, deep Stacks integration, AI Assistant, and MCP',
    items: [
      'SQLite, MySQL, MariaDB, PostgreSQL, SingleStore, Vitess, Turso/libSQL, DynamoDB, and Redis support.',
      'Staged transactional row editing with SQL review, optimistic conflict rollback, undo, and DDL proposals.',
      'Stacks project discovery, model relations, state machines, Tinker editing, migrations, and Rule 10 masking.',
      'Schema-only AI Assistant (BYOK / local Ollama), opt-in MCP JSON-RPC server, and interactive SVG diagrams.',
      'Published through Pantry (github.com/stacksjs/querybird) and GitHub Releases with SHA-256 checksums.',
    ],
  },
  {
    version: '0.1.0-alpha.6',
    date: '2026-12-30',
    title: 'Marketing site, brand mark, and engine request portal',
    items: [
      'Built the querybird.org cinema-bento home page and inner pages in Stacks blue.',
      'Added public /api/plans and /api/engine-requests endpoints isolated to the website database.',
    ],
  },
  {
    version: '0.1.0-alpha.5',
    date: '2026-12-30',
    title: 'AI Assistant, opt-in MCP server, Schema Diagram, and Pro licensing',
    items: [
      'Added schema-only AI Assistant right pane with explicit write approval and BYOK keychain storage.',
      'Added opt-in local MCP JSON-RPC server with SHA-256 hashed bearer tokens and Rule 10 masking.',
      'Added interactive Schema Diagram tab with Stacks model relations, FK connectors, and SVG export.',
      'Added Pro ($39) and Lifetime ($149) license activation and Settings tabs.',
    ],
  },
  {
    version: '0.1.0-alpha.4',
    date: '2026-12-30',
    title: 'SingleStore, Vitess, Turso/libSQL, DynamoDB, and Redis',
    items: [
      'Added Turso/libSQL Hrana adapter with exact large integers and unsupported-PRAGMA guards.',
      'Added Redis adapter and keyspace tab built strictly on SCAN (never KEYS).',
      'Added DynamoDB adapter and item browser with PartiQL support and full-scan warnings.',
      'Enabled SingleStore and Vitess (port 15306) with shard partial-apply review warnings.',
    ],
  },
  {
    version: '0.1.0-alpha.3',
    date: '2026-12-30',
    title: 'Deep Stacks integration and SSH tunnels',
    items: [
      'Added Stacks project auto-discovery, App/Traits/Framework sidebar grouping, and model metadata.',
      'Added Rule 10 masking for hidden, sensitive, and encrypted columns across grids and MCP.',
      'Added Raw SQL vs Through the model editing via persistent buddy tinker --serve sessions.',
      'Added Migrations, Queue, Slow queries, and Audit project tabs plus SSH tunnel profiles.',
    ],
  },
  {
    version: '0.1.0-alpha.2',
    date: '2026-12-30',
    title: 'Safe transactional editing, Explain plans, Structure editor, and CSV/JSON import',
    items: [
      'Added staged row editing, SQL review drawer, optimistic conflict rollback, and undo.',
      'Added Structure tab with reviewed DDL proposals, Explain query plan tab, and Server Processes/Users.',
    ],
  },
  {
    version: '0.1.0-alpha.1',
    date: '2026-12-29',
    title: 'Browse and query SQLite, MySQL, MariaDB, and PostgreSQL',
    items: [
      'Built Craft Studio shell, paged DataGrid, CodeEditor with catalog completion, server-side cancel, and CSV/JSON/SQL export.',
    ],
  },
] as const

export interface DownloadArtifact {
  platform: string
  arch: string
  state: string
  filename: string
  url: string
  size: string
  checksum: string
  icon: string
}

export const DOWNLOAD_VERSION = '0.1.3'
export const DOWNLOAD_RELEASE_URL = `https://github.com/stacksjs/querybird/releases/tag/v${DOWNLOAD_VERSION}`
export const DOWNLOAD_CHECKSUMS_URL = `https://github.com/stacksjs/querybird/releases/download/v${DOWNLOAD_VERSION}/checksums.txt`

const releaseAsset = (filename: string): string =>
  `https://github.com/stacksjs/querybird/releases/download/v${DOWNLOAD_VERSION}/${filename}`

export const DOWNLOAD_ARTIFACTS: readonly DownloadArtifact[] = [
  {
    platform: 'macOS',
    arch: 'Apple Silicon (arm64)',
    state: 'Available',
    filename: `QueryBird-${DOWNLOAD_VERSION}-darwin-arm64.dmg`,
    url: releaseAsset(`QueryBird-${DOWNLOAD_VERSION}-darwin-arm64.dmg`),
    size: '~25 MB',
    checksum: 'SHA-256 in checksums.txt',
    icon: 'i-hugeicons-apple',
  },
  {
    platform: 'Windows',
    arch: 'x64 (64-bit)',
    state: 'Available',
    filename: `QueryBird-${DOWNLOAD_VERSION}-win32-x64.zip`,
    url: releaseAsset(`QueryBird-${DOWNLOAD_VERSION}-win32-x64.zip`),
    size: '~14 MB',
    checksum: 'SHA-256 in checksums.txt',
    icon: 'i-hugeicons-computer',
  },
  {
    platform: 'Linux',
    arch: 'x64 (64-bit)',
    state: 'Available',
    filename: `QueryBird-${DOWNLOAD_VERSION}-linux-x64.tar.gz`,
    url: releaseAsset(`QueryBird-${DOWNLOAD_VERSION}-linux-x64.tar.gz`),
    size: '~13 MB',
    checksum: 'SHA-256 in checksums.txt',
    icon: 'i-hugeicons-terminal',
  },
] as const
