import type { SupportedDialect } from 'bun-query-builder/inspect'
import type { Suggestion } from './complete'

interface SnippetSpec {
  label: string
  detail: string
  insert: (dialect: SupportedDialect) => string
}

const SNIPPETS: SnippetSpec[] = [
  {
    label: 'cte',
    detail: 'WITH common table expression',
    insert: () => 'WITH summary AS (\n  SELECT *\n  FROM table_name\n  WHERE condition\n)\nSELECT * FROM summary LIMIT 100;',
  },
  {
    label: 'upsert',
    detail: 'Insert or update on conflict',
    insert: dialect => (dialect === 'mysql' || dialect === 'singlestore' || dialect === 'vitess')
      ? 'INSERT INTO table_name (id, name)\nVALUES (1, \'value\')\nON DUPLICATE KEY UPDATE name = VALUES(name);'
      : 'INSERT INTO table_name (id, name)\nVALUES (1, \'value\')\nON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;',
  },
  {
    label: 'window',
    detail: 'ROW_NUMBER() OVER (PARTITION BY …)',
    insert: () => 'SELECT\n  *,\n  ROW_NUMBER() OVER (PARTITION BY group_col ORDER BY created_at DESC) AS rn\nFROM table_name\nLIMIT 100;',
  },
  {
    label: 'idx',
    detail: 'Create index statement',
    insert: dialect => dialect === 'postgres'
      ? 'CREATE INDEX CONCURRENTLY idx_table_col ON table_name (column_name);'
      : 'CREATE INDEX idx_table_col ON table_name (column_name);',
  },
  {
    label: 'count_group',
    detail: 'Count rows grouped by column',
    insert: () => 'SELECT column_name, COUNT(*) AS total\nFROM table_name\nGROUP BY column_name\nORDER BY total DESC\nLIMIT 50;',
  },
]

const SNIPPET_CACHE = new Map<SupportedDialect, Suggestion[]>()

/** Dialect-aware SQL snippet completions offered at the start of a statement. */
export function snippetsFor(dialect: SupportedDialect): Suggestion[] {
  let cached = SNIPPET_CACHE.get(dialect)
  if (!cached) {
    cached = SNIPPETS.map(s => ({
      label: s.label,
      insert: s.insert(dialect),
      detail: `snippet · ${s.detail}`,
      kind: 'keyword',
      boost: -15,
    }))
    SNIPPET_CACHE.set(dialect, cached)
  }
  return cached
}
