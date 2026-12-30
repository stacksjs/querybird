import type { ProjectModelMeta } from '../stacks/models'

export interface StacksCodeResult {
  code: string
  exact: boolean
  note?: string
}

/**
 * Convert a SQL query into idiomatic Stacks `db` query-builder or `Model` code.
 * When a query uses constructs with no direct builder equivalent (CTEs, window
 * functions, UNIONs, DDL), returns a `db.rawQuery(...)` call and says why.
 */
export function sqlToStacksCode(rawSql: string, models: ProjectModelMeta[] = []): StacksCodeResult {
  const sql = rawSql.trim().replace(/;+\s*$/, '')
  if (!sql)
    return { code: '', exact: false, note: 'Write a SQL statement first.' }

  // Constructs that do not map cleanly to chained query-builder calls
  if (/^\s*WITH\b/i.test(sql) || /\bUNION(?:\s+ALL)?\b/i.test(sql) || /\bOVER\s*\(/i.test(sql)) {
    return {
      code: `const rows = await db.rawQuery(\`${escapeTemplate(sql)}\`)`,
      exact: false,
      note: 'This query uses CTEs, UNION, or window functions that have no direct model builder equivalent, so it is wrapped in db.rawQuery().',
    }
  }

  const selectMatch = /^SELECT\s+(DISTINCT\s+)?([\s\S]+?)\s+FROM\s+[`"]?([\w.]+)[`"]?(?:\s+(?:AS\s+)?(?!(?:WHERE|ORDER|GROUP|LIMIT|OFFSET|JOIN|LEFT|RIGHT|INNER|OUTER|CROSS|HAVING|UNION)\b)([A-Za-z_]\w*))?([\s\S]*)$/i.exec(sql)
  if (selectMatch) {
    const distinct = Boolean(selectMatch[1])
    const colsRaw = selectMatch[2]!.trim()
    const tableFull = selectMatch[3]!
    const tableName = tableFull.includes('.') ? tableFull.split('.').pop()! : tableFull
    const rest = selectMatch[5] ?? ''

    // If there are JOINs or GROUP BY / HAVING, emit `db.selectFrom` if simple or `rawQuery`
    if (/\bJOIN\b/i.test(rest) || /\bGROUP\s+BY\b/i.test(rest) || /\bHAVING\b/i.test(rest)) {
      return {
        code: `const rows = await db.rawQuery(\`${escapeTemplate(sql)}\`)`,
        exact: false,
        note: 'Queries with JOIN, GROUP BY, or HAVING are emitted as db.rawQuery() so semantics stay exact.',
      }
    }

    const model = models.find(m => m.table.toLowerCase() === tableName.toLowerCase())
    const lines: string[] = []
    if (model) {
      lines.push(`const rows = ${model.name}`)
    }
    else {
      lines.push(`const rows = db.selectFrom(${JSON.stringify(tableName)})`)
    }

    if (colsRaw !== '*') {
      const cols = colsRaw.split(',').map(c => c.trim().replace(/^[`"]|[`"]$/g, '')).filter(Boolean)
      if (cols.some(c => /[()]/.test(c))) {
        return {
          code: `const rows = await db.rawQuery(\`${escapeTemplate(sql)}\`)`,
          exact: false,
          note: 'Queries selecting SQL expressions or aggregates are emitted as db.rawQuery() so nothing changes meaning.',
        }
      }
      if (cols.length)
        lines.push(`  .select([${cols.map(c => JSON.stringify(c)).join(', ')}])`)
    }
    else if (!model) {
      lines.push('  .selectAll()')
    }

    if (distinct)
      lines.push('  .distinct()')

    const whereMatch = /\bWHERE\s+([\s\S]+?)(?=\s+ORDER\s+BY\b|\s+LIMIT\b|\s+OFFSET\b|$)/i.exec(rest)
    if (whereMatch) {
      const clauses = parseSimpleWhere(whereMatch[1]!)
      if (!clauses) {
        return {
          code: `const rows = await db.rawQuery(\`${escapeTemplate(sql)}\`)`,
          exact: false,
          note: 'This WHERE clause uses OR or nested expressions that have no one-line builder equivalent.',
        }
      }
      for (const clause of clauses) {
        if (clause.op === 'IS NULL')
          lines.push(`  .whereNull(${JSON.stringify(clause.column)})`)
        else if (clause.op === 'IS NOT NULL')
          lines.push(`  .whereNotNull(${JSON.stringify(clause.column)})`)
        else
          lines.push(`  .where(${JSON.stringify(clause.column)}, ${JSON.stringify(clause.op)}, ${clause.literal})`)
      }
    }

    const orderMatch = /\bORDER\s+BY\s+([\s\S]+?)(?=\s+LIMIT\b|\s+OFFSET\b|$)/i.exec(rest)
    if (orderMatch) {
      for (const part of orderMatch[1]!.split(',')) {
        const m = /^\s*[`"]?(\w+)[`"]?(?:\s+(ASC|DESC))?\s*$/i.exec(part)
        if (m)
          lines.push(`  .orderBy(${JSON.stringify(m[1]!)}, ${JSON.stringify((m[2] ?? 'asc').toLowerCase())})`)
      }
    }

    const limitMatch = /\bLIMIT\s+(\d+)/i.exec(rest)
    if (limitMatch)
      lines.push(`  .limit(${limitMatch[1]})`)

    const offsetMatch = /\bOFFSET\s+(\d+)/i.exec(rest)
    if (offsetMatch)
      lines.push(`  .offset(${offsetMatch[1]})`)

    lines.push('  .get()')
    return { code: lines.join('\n'), exact: true }
  }

  return {
    code: `await db.rawQuery(\`${escapeTemplate(sql)}\`)`,
    exact: false,
    note: 'This statement has no direct model builder equivalent, so it is wrapped in db.rawQuery().',
  }
}

interface SimpleWhereClause {
  column: string
  op: string
  literal?: string
}

function parseSimpleWhere(clause: string): SimpleWhereClause[] | null {
  if (/\bOR\b/i.test(clause) || /[()]/.test(clause))
    return null
  const parts = clause.split(/\s+AND\s+/i).map(s => s.trim()).filter(Boolean)
  const out: SimpleWhereClause[] = []
  for (const part of parts) {
    const nullMatch = /^[`"]?(\w+)[`"]?\s+IS\s+(NOT\s+)?NULL$/i.exec(part)
    if (nullMatch) {
      out.push({ column: nullMatch[1]!, op: nullMatch[2] ? 'IS NOT NULL' : 'IS NULL' })
      continue
    }
    const cmpMatch = /^[`"]?(\w+)[`"]?\s*(=|!=|<>|>=|<=|>|<|LIKE|ILIKE)\s*(.+)$/i.exec(part)
    if (!cmpMatch)
      return null
    const rawVal = cmpMatch[3]!.trim()
    let literal: string
    if (/^'(?:[^']|'')*'$/.test(rawVal))
      literal = JSON.stringify(rawVal.slice(1, -1).replace(/''/g, '\''))
    else if (/^-?\d+(?:\.\d+)?$/.test(rawVal) || /^(?:true|false)$/i.test(rawVal))
      literal = rawVal.toLowerCase()
    else
      return null
    out.push({ column: cmpMatch[1]!, op: cmpMatch[2]!.toUpperCase(), literal })
  }
  return out
}

function escapeTemplate(sql: string): string {
  return sql.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
}
