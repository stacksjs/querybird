import type { SupportedDialect } from 'bun-query-builder/inspect'

const words = (text: string): string[] => text.trim().split(/\s+/)

/** Keywords worth offering while typing. */
export const KEYWORDS = words(`SELECT FROM WHERE AND OR NOT IN IS NULL LIKE BETWEEN EXISTS CASE WHEN THEN ELSE END AS ON USING JOIN LEFT RIGHT INNER FULL
  CROSS OUTER GROUP ORDER BY HAVING LIMIT OFFSET DISTINCT UNION ALL EXCEPT INTERSECT WITH RECURSIVE ASC DESC INSERT INTO VALUES UPDATE SET DELETE CREATE
  TABLE INDEX VIEW UNIQUE PRIMARY KEY FOREIGN REFERENCES DEFAULT CHECK CONSTRAINT ALTER ADD COLUMN DROP RENAME TO IF BEGIN COMMIT ROLLBACK EXPLAIN OVER
  PARTITION WINDOW TRUE FALSE CAST INTERVAL`)

const MORE: Partial<Record<SupportedDialect, string[]>> = {
  postgres: words('ILIKE RETURNING CONFLICT DO NOTHING LATERAL MATERIALIZED FILTER ANALYZE NULLS FIRST LAST SIMILAR ARRAY FETCH ONLY TRUNCATE'),
  sqlite: words('RETURNING CONFLICT DO NOTHING GLOB PRAGMA NULLS FIRST LAST AUTOINCREMENT REPLACE INDEXED WITHOUT ROWID STRICT'),
  mysql: words('DUPLICATE REPLACE IGNORE REGEXP RLIKE SHOW DESCRIBE USE DIV XOR LATERAL FORCE STRAIGHT_JOIN AUTO_INCREMENT TRUNCATE ANALYZE'),
}

const FUNCTIONS = words('count sum avg min max coalesce nullif lower upper trim length replace round abs cast substr row_number rank dense_rank lag lead first_value last_value')
const MORE_FUNCTIONS: Partial<Record<SupportedDialect, string[]>> = {
  postgres: words(`now date_trunc extract age to_char to_date to_timestamp concat concat_ws string_agg array_agg json_agg jsonb_agg json_build_object jsonb_build_object jsonb_set
    generate_series greatest least split_part regexp_replace regexp_matches position left right lpad rpad md5 gen_random_uuid unnest array_length ceil floor random percentile_cont`),
  sqlite: words('date time datetime julianday strftime unixepoch group_concat total ifnull iif instr printf typeof json_extract json_each json_group_array json_object hex quote random changes last_insert_rowid'),
  mysql: words(`now curdate date_format date_add date_sub datediff timestampdiff unix_timestamp from_unixtime str_to_date concat concat_ws group_concat ifnull if json_extract
    json_unquote json_object json_arrayagg greatest least left right lpad rpad locate substring_index char_length md5 sha2 uuid ceil floor rand last_insert_id`),
}

const family = (dialect: SupportedDialect): SupportedDialect => dialect === 'singlestore' || dialect === 'vitess' ? 'mysql' : dialect

export const keywordsOf = (dialect: SupportedDialect): string[] => [...KEYWORDS, ...(MORE[family(dialect)] ?? [])]
export const functionsOf = (dialect: SupportedDialect): string[] => [...FUNCTIONS, ...(MORE_FUNCTIONS[family(dialect)] ?? [])]

/** Words that end a table's name instead of being its alias. */
export const NOT_ALIASES = new Set(words(`WHERE ON USING JOIN LEFT RIGHT INNER FULL CROSS OUTER NATURAL GROUP ORDER HAVING LIMIT OFFSET UNION EXCEPT INTERSECT SET VALUES SELECT
  RETURNING WINDOW FETCH FOR LATERAL AS DEFAULT INDEXED NOT FORCE USE IGNORE STRAIGHT_JOIN TABLESAMPLE PARTITION WHEN THEN AND OR DO`))
