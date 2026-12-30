export interface EngineCardInfo {
  slug: string
  name: string
  status: string
  summary: string
  detail: string
  icon: string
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
  },
  {
    slug: 'mysql',
    name: 'MySQL and MariaDB',
    status: 'Tested on a live server',
    summary: 'Native Bun SQL client with TLS, JSON plans, and server-side KILL QUERY.',
    detail: 'Verified against live MySQL 9.2 for transactional rollback, cancel, and read-only enforcement.',
    icon: 'i-hugeicons-database-01',
  },
  {
    slug: 'postgres',
    name: 'PostgreSQL',
    status: 'Tested on a live server',
    summary: 'Schemas, enums, JSONB, exact numerics, and pg_cancel_backend.',
    detail: 'Enforces default_transaction_read_only on every read-only statement.',
    icon: 'i-hugeicons-database-02',
  },
  {
    slug: 'singlestore',
    name: 'SingleStore',
    status: 'MySQL wire protocol',
    summary: 'Connects over the MySQL protocol with shard-aware review warnings.',
    detail: 'Notes partial-apply risk across shards during staged change review.',
    icon: 'i-hugeicons-server-stack-01',
  },
  {
    slug: 'vitess',
    name: 'Vitess',
    status: 'MySQL wire protocol',
    summary: 'Port 15306 defaults, shard partial-apply warnings, and keyspace browsing.',
    detail: 'Review step warns when multi-row updates can span shards.',
    icon: 'i-hugeicons-server-stack-02',
  },
  {
    slug: 'turso',
    name: 'Turso and libSQL',
    status: 'Tested on an HTTP emulator',
    summary: 'Hrana HTTP pipeline client with exact large integers and auth tokens.',
    detail: 'Refuses remote VACUUM, ATTACH, and non-inspection PRAGMAs cleanly.',
    icon: 'i-hugeicons-cloud',
  },
  {
    slug: 'dynamodb',
    name: 'DynamoDB',
    status: 'Tested on an HTTP emulator',
    summary: 'Item view, key and GSI queries, PartiQL, and full-scan warnings.',
    detail: 'Preserves exact numeric strings; asks before running an unindexed Scan.',
    icon: 'i-hugeicons-layers-01',
  },
  {
    slug: 'redis',
    name: 'Redis',
    status: 'Verified by unit suite',
    summary: 'Key browser built strictly on SCAN (never KEYS), typed editors, and TTL.',
    detail: 'Enforces a read-only command allowlist on locked connections.',
    icon: 'i-hugeicons-key-01',
  },
] as const
