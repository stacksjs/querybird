import { highlightSql } from './highlight'

export interface EngineCardInfo {
  slug: string
  name: string
  status: string
  summary: string
  detail: string
  icon: string
  works: readonly string[]
  limits: readonly string[]
  sampleSql: string
}

/** Honest status for all eight engine families from docs/plan.md Section 8. */
export const ENGINE_CARDS: readonly EngineCardInfo[] = [
  {
    slug: 'sqlite',
    name: 'SQLite',
    status: 'Tested on a live engine',
    summary: 'Opened directly with bun:sqlite, read-only when locked, WAL safe.',
    detail: 'Exact 64-bit integers, blobs, EXPLAIN QUERY PLAN, and zero-config file drop.',
    icon: 'i-hugeicons-database',
    works: [
      'Direct file drop and local SQLite/WAL databases',
      'Transactional staged editing with conflict rollback and undo',
      'EXPLAIN QUERY PLAN, CSV/JSON/SQL export, and Structure DDL',
    ],
    limits: [
      'Server process lists and database user management do not apply to SQLite files.',
      'SQLite does not run concurrent sessions on a single locked writer.',
    ],
    sampleSql: `SELECT id, status, total_cents\nFROM "orders"\nORDER BY "id" DESC\nLIMIT 50;`,
  },
  {
    slug: 'mysql',
    name: 'MySQL and MariaDB',
    status: 'Tested on a live server',
    summary: 'Native Bun SQL client with TLS, JSON plans, and server-side KILL QUERY.',
    detail: 'Verified against live MySQL 9.2 for transactional rollback, cancel, and read-only enforcement.',
    icon: 'i-hugeicons-database-01',
    works: [
      'Native Bun SQL client over TLS (prefer, require, or verify certificate)',
      'Server-side query cancel via KILL QUERY on a second connection',
      'JSON EXPLAIN plans, SHOW FULL PROCESSLIST, and mysql.user inspection',
    ],
    limits: [
      'Stacks migrate:align is not available on MySQL; use generated migrations instead.',
    ],
    sampleSql: `SELECT id, status, total_cents\nFROM \`orders\`\nWHERE \`status\` = 'paid'\nLIMIT 100;`,
  },
  {
    slug: 'postgres',
    name: 'PostgreSQL',
    status: 'Tested on a live server',
    summary: 'Schemas, enums, JSONB, exact numerics, and pg_cancel_backend.',
    detail: 'Enforces default_transaction_read_only on every read-only statement.',
    icon: 'i-hugeicons-database-02',
    works: [
      'Multi-schema catalog, enums, materialized views, JSONB, and bytea',
      'Session-enforced read-only via SET default_transaction_read_only = on',
      'pg_cancel_backend query stop, EXPLAIN (FORMAT JSON), pg_stat_activity, and pg_roles',
    ],
    limits: [
      'Named prepared statements are disabled so connections work cleanly behind PgBouncer.',
    ],
    sampleSql: `SELECT id, status, total_cents\nFROM "public"."orders"\nWHERE "status" = 'paid'\nORDER BY "id" DESC\nLIMIT 100;`,
  },
  {
    slug: 'singlestore',
    name: 'SingleStore',
    status: 'MySQL wire protocol',
    summary: 'Connects over the MySQL protocol with shard-aware review warnings.',
    detail: 'Notes partial-apply risk across shards during staged change review.',
    icon: 'i-hugeicons-server-stack-01',
    works: [
      'Connects over MySQL wire protocol on port 3306 with TLS support',
      'Staged change review explicitly warns about cross-shard partial apply',
    ],
    limits: [
      'SingleStore does not enforce SQL foreign keys; use Stacks model relations for navigation.',
    ],
    sampleSql: `SELECT id, status\nFROM \`orders\`\nLIMIT 100;`,
  },
  {
    slug: 'vitess',
    name: 'Vitess',
    status: 'MySQL wire protocol',
    summary: 'Port 15306 defaults, shard partial-apply warnings, and keyspace browsing.',
    detail: 'Review step warns when multi-row updates can span shards.',
    icon: 'i-hugeicons-server-stack-02',
    works: [
      'MySQL wire protocol defaulting to VTGate port 15306',
      'Review drawer warns when multi-row edits may span Vitess shards',
    ],
    limits: [
      'Online DDL workflows and VSchema routing remain managed by Vitess VTGate.',
    ],
    sampleSql: `SELECT id, status\nFROM \`orders\`\nLIMIT 100;`,
  },
  {
    slug: 'turso',
    name: 'Turso and libSQL',
    status: 'Tested on an HTTP emulator',
    summary: 'Hrana HTTP pipeline client with exact large integers and auth tokens.',
    detail: 'Refuses remote VACUUM, ATTACH, and non-inspection PRAGMAs cleanly.',
    icon: 'i-hugeicons-cloud',
    works: [
      'Connects via libsql://, https://, or local sqld HTTP endpoints with auth token',
      'Preserves 64-bit integers as exact strings over Hrana',
      'Blocks remote writes when connection access mode is read-only',
    ],
    limits: [
      'Remote servers refuse VACUUM, ATTACH, and mutating PRAGMAs; QueryBird explains why up front.',
      'Stacks calls Turso experimental and tests it against a local libSQL server.',
    ],
    sampleSql: `SELECT id, status\nFROM "orders"\nLIMIT 50;`,
  },
  {
    slug: 'dynamodb',
    name: 'DynamoDB',
    status: 'Tested on an HTTP emulator',
    summary: 'Item view, key and GSI queries, PartiQL, and full-scan warnings.',
    detail: 'Preserves exact numeric strings; asks before running an unindexed Scan.',
    icon: 'i-hugeicons-layers-01',
    works: [
      'Zero-dependency AWS SigV4 client for AWS regions and DynamoDB Local',
      'Partition/Sort key and GSI/LSI query browser with JSON item editor',
      'Warns and asks before running a full table Scan; supports basic PartiQL SELECT',
    ],
    limits: [
      'Stacks ORM model features do not apply to DynamoDB tables.',
    ],
    sampleSql: `SELECT * FROM "Orders" WHERE pk = 'ORDER#1' LIMIT 25;`,
  },
  {
    slug: 'redis',
    name: 'Redis',
    status: 'Verified by unit suite',
    summary: 'Key browser built strictly on SCAN (never KEYS), typed editors, and TTL.',
    detail: 'Enforces a read-only command allowlist on locked connections.',
    icon: 'i-hugeicons-key-01',
    works: [
      'Incremental SCAN keyspace browser (KEYS is always refused)',
      'Editors for string, hash, list, set, and zset values plus TTL and memory usage',
      'Interactive command tab with strict read-only allowlist when locked',
    ],
    limits: [
      'Relational SQL features (joins, migrations, structure DDL) do not apply to Redis.',
    ],
    sampleSql: `SCAN 0 MATCH user:* COUNT 50`,
  },
] as const

const ENGINE_BY_SLUG = new Map<string, EngineCardInfo>(ENGINE_CARDS.map(item => [item.slug, item]))
const ENGINE_SAMPLE_HTML = new Map<string, string>(ENGINE_CARDS.map(item => [item.slug, highlightSql(item.sampleSql)]))

export const engineBySlug = (slug: string): EngineCardInfo | undefined =>
  ENGINE_BY_SLUG.get(slug)

export const engineSampleHtml = (slug: string): string =>
  ENGINE_SAMPLE_HTML.get(slug) ?? ''
