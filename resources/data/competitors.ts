export interface ComparisonRow {
  topic: string
  querybird: string
  competitor: string
  source: string
}

export interface CompetitorDetail {
  slug: string
  name: string
  checkedAt: string
  chooseThemIf: readonly string[]
  chooseQueryBirdIf: readonly string[]
  rows: readonly ComparisonRow[]
}

export const COMPETITORS: readonly CompetitorDetail[] = [
  {
    slug: 'tableplus',
    name: 'TablePlus',
    checkedAt: '2026-12-30',
    chooseThemIf: [
      'You need niche engines outside our 8 families today (such as Oracle, Cassandra, ClickHouse, or SQL Server).',
      'You want an iOS mobile companion app right now.',
      'You already rely on TablePlus plugins and established team workflows.',
    ],
    chooseQueryBirdIf: [
      'You want unlimited tabs, windows, and filters on local databases for free.',
      'You build with Stacks and want model relations, state validation, masked columns, and migration previews built in.',
      'You want a $39 one-time Pro license for 2 devices instead of $99 for 1 device.',
    ],
    rows: [
      { topic: 'Free tier limits', querybird: 'Unlimited tabs, windows, and filters locally', competitor: 'Limited to 2 tabs, 2 windows, and 2 filters', source: 'tableplus.com/pricing (checked 2026-12-30)' },
      { topic: 'Pro license (2 devices)', querybird: '$39 once (1 year of updates, 2 devices)', competitor: '$99 (1 device) or $129 (2 devices)', source: 'tableplus.com/pricing (checked 2026-12-30)' },
      { topic: 'Database engines', querybird: '8 families (SQLite, MySQL/MariaDB, Postgres, SingleStore, Vitess, Turso, DynamoDB, Redis)', competitor: '24+ engines including SQL Server and Oracle', source: 'tableplus.com (checked 2026-12-30)' },
      { topic: 'App model awareness', querybird: 'Reads Stacks models, relations, states, masking, and migrations', competitor: 'Tables and SQL foreign keys only', source: 'Product inspection (2026-12-30)' },
      { topic: 'AI & MCP safety', querybird: 'Schema-only default, BYOK, opt-in local MCP with hashed tokens', competitor: 'Third-party plugins only', source: 'Product inspection (2026-12-30)' },
    ],
  },
  {
    slug: 'datagrip',
    name: 'DataGrip',
    checkedAt: '2026-12-30',
    chooseThemIf: [
      'You spend all day writing complex PL/SQL, stored procedures, or refactoring giant enterprise schemas across Oracle and SQL Server.',
      'You already pay for the JetBrains All Products Pack and love the IntelliJ ecosystem.',
    ],
    chooseQueryBirdIf: [
      'You want a lightweight desktop app that opens quickly without JVM memory overhead.',
      'You prefer a one-time license ($39) over an ongoing annual subscription.',
      'You want first-class Stacks model integration and local MCP support.',
    ],
    rows: [
      { topic: 'Pricing model', querybird: 'Free locally; $39 once (Pro) or $149 Lifetime', competitor: 'Annual subscription (JetBrains individual/org)', source: 'jetbrains.com/datagrip/buy (checked 2026-12-30)' },
      { topic: 'Footprint', querybird: 'Native Craft webview + compiled Bun agent', competitor: 'Full JVM IDE', source: 'Product inspection (2026-12-30)' },
      { topic: 'SQL refactoring depth', querybird: 'Completion, formatting, explain, and SQL-to-Stacks conversion', competitor: 'Deep cross-file SQL refactoring and procedural debugger', source: 'jetbrains.com/datagrip (checked 2026-12-30)' },
      { topic: 'Stacks models & migrations', querybird: 'Built in (App/Traits/Framework grouping, tinker edits)', competitor: 'Not built in', source: 'Product inspection (2026-12-30)' },
    ],
  },
  {
    slug: 'dbeaver',
    name: 'DBeaver',
    checkedAt: '2026-12-30',
    chooseThemIf: [
      'You need JDBC drivers for dozens of enterprise data warehouses (Snowflake, BigQuery, Redshift, SAP HANA).',
      'You want an open-source Community edition that supports remote servers without a license.',
    ],
    chooseQueryBirdIf: [
      'You want a clean, calm macOS/Windows/Linux Studio interface instead of Eclipse panels.',
      'You want staged SQL review with optimistic conflict rollback on every row edit.',
      'You work with Stacks projects, Turso, DynamoDB, or Redis in one app.',
    ],
    rows: [
      { topic: 'UI shell', querybird: 'Studio design system with keyboard-first palette (Cmd+P)', competitor: 'Eclipse RCP workbench', source: 'dbeaver.io (checked 2026-12-30)' },
      { topic: 'Driver setup', querybird: 'Bundled native Bun clients, zero JDBC downloads', competitor: 'Downloads JDBC JARs per driver', source: 'dbeaver.io (checked 2026-12-30)' },
      { topic: 'NoSQL (Redis & DynamoDB)', querybird: 'Included (SCAN key browser and DynamoDB item browser)', competitor: 'Requires paid DBeaver PRO editions', source: 'dbeaver.com/editions (checked 2026-12-30)' },
    ],
  },
  {
    slug: 'beekeeper-studio',
    name: 'Beekeeper Studio',
    checkedAt: '2026-12-30',
    chooseThemIf: [
      'You want a mature open-source cross-platform SQL editor with SQL Server, Oracle, and Firebird support.',
      'You already use Beekeeper team cloud sync for shared queries.',
    ],
    chooseQueryBirdIf: [
      'You want native Stacks project awareness (models, states, masking, migrations, tinker updates).',
      'You want Redis and DynamoDB browsers alongside relational engines.',
      'You want built-in schema-only AI and opt-in local MCP with query history attribution.',
    ],
    rows: [
      { topic: 'Runtime', querybird: 'Craft native webview + compiled Bun agent', competitor: 'Electron', source: 'beekeeperstudio.io (checked 2026-12-30)' },
      { topic: 'Engines', querybird: '8 families including Turso, DynamoDB, and Redis', competitor: 'Relational SQL engines plus Cassandra/MongoDB in Ultimate', source: 'beekeeperstudio.io/pricing (checked 2026-12-30)' },
      { topic: 'Stacks framework integration', querybird: 'Built in', competitor: 'Not built in', source: 'Product inspection (2026-12-30)' },
    ],
  },
] as const

export const competitorBySlug = (slug: string): CompetitorDetail | undefined =>
  COMPETITORS.find(item => item.slug === slug)
