import { describe, expect, test } from 'bun:test'
import { formatSql } from '../../app/QueryBird/sql/format'

describe('formatting', () => {
  test('a short query stays short', () => {
    expect(formatSql('select id,name from users where id=1 and active order by name desc limit 5', 'postgres')).toBe('SELECT id, name\nFROM users\nWHERE id = 1 AND active\nORDER BY name DESC\nLIMIT 5')
  })

  test('a long one gets a line for each part', () => {
    expect(formatSql(`select customers.id, customers.name, count(*) as orders_placed, sum(orders.total) as spent from customers left join orders on orders.customer_id = customers.id where customers.created_at between '2024-01-01' and '2024-12-31' and customers.email like '%@example.com' group by 1, 2`, 'postgres')).toBe(`SELECT
  customers.id,
  customers.name,
  count(*) AS orders_placed,
  sum(orders.total) AS spent
FROM customers
LEFT JOIN orders ON orders.customer_id = customers.id
WHERE customers.created_at BETWEEN '2024-01-01' AND '2024-12-31'
  AND customers.email LIKE '%@example.com'
GROUP BY 1, 2`)
  })

  test('nested queries step in', () => {
    expect(formatSql('select * from (select id from a where x in (select 1)) t', 'mysql')).toBe('SELECT *\nFROM (\n  SELECT id\n  FROM a\n  WHERE x IN (\n    SELECT 1\n  )\n) t')
  })

  test('nothing but spaces and keywords changes', () => {
    const scripts = [
      `SELECT 'a  b', "Mixed Case", $$ x  ; y $$ -- why\nFROM t;;`, 'select a::int, -1, a - -1, b[1], x->>\'y\', :name, $1 from s."T"', 'insert into t (a, b) values (1, \'x\'), (2, NULL) on conflict (a) do update set b = excluded.b',
      'create function f() returns int as $$ begin return 1; end $$ language plpgsql', 'select /* one */ 1; select 2', 'with a as (select 1), b as (select 2) select * from a, b', 'select (', '', 'select case when a then 1 else 2 end from t where a = 1 -- last',
    ]
    const key = (sql: string): string => sql.replace(/\s+/g, '').replace(/;+/g, ';').toLowerCase()
    for (const sql of scripts) {
      const formatted = formatSql(sql, 'postgres')
      expect(key(formatted)).toBe(key(sql))
      expect(formatSql(formatted, 'postgres')).toBe(formatted)
    }
  })
})
