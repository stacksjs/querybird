import type { SupportedDialect } from 'bun-query-builder/inspect'
import type { Token } from './tokens'
import { tokenize } from './tokens'
import { functionsOf, keywordsOf } from './words'

/** Each opens a line of its own at the level of its query. Longest first. */
const CLAUSES = ['INSERT INTO', 'DELETE FROM', 'UNION ALL', 'GROUP BY', 'ORDER BY', 'PARTITION BY', 'ON CONFLICT', 'ON DUPLICATE KEY UPDATE', 'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'FULL JOIN', 'CROSS JOIN', 'NATURAL JOIN', 'WITH RECURSIVE', 'SELECT DISTINCT', 'SELECT', 'FROM', 'WHERE', 'HAVING', 'LIMIT', 'OFFSET', 'JOIN', 'UNION', 'EXCEPT', 'INTERSECT', 'VALUES', 'SET', 'UPDATE', 'RETURNING', 'WITH', 'WINDOW']
  .map(text => text.split(' ')).sort((a, b) => b.length - a.length)
/** What follows is a list or a condition, one part to a line when it is long. */
const LISTS = new Set(['SELECT', 'SELECT DISTINCT', 'SET', 'GROUP BY', 'ORDER BY', 'RETURNING', 'VALUES', 'WITH', 'WITH RECURSIVE', 'WINDOW'])
const CONDITIONS = new Set(['WHERE', 'HAVING'])
const WIDTH = 80
const INDENT = '  '

const KEYWORD_SETS = new Map<SupportedDialect, Set<string>>()
const FUNCTION_SETS = new Map<SupportedDialect, Set<string>>()

function dialectSets(dialect: SupportedDialect): { keywords: Set<string>, functions: Set<string> } {
  let keywords = KEYWORD_SETS.get(dialect)
  let functions = FUNCTION_SETS.get(dialect)
  if (!keywords || !functions) {
    keywords = new Set([...keywordsOf(dialect), 'NATURAL', 'NO', 'ACTION', 'CASCADE', 'TEMPORARY', 'FOR', 'ROWS', 'RANGE', 'PRECEDING', 'FOLLOWING', 'UNBOUNDED', 'CURRENT', 'ROW'])
    functions = new Set(functionsOf(dialect).map(name => name.toUpperCase()))
    KEYWORD_SETS.set(dialect, keywords)
    FUNCTION_SETS.set(dialect, functions)
  }
  return { keywords, functions }
}

/**
 * Lays a script out: keywords in capitals, a clause to a line. Only the space
 * between words and the case of keywords change. If anything else would, the
 * script comes back as it was.
 */
export function formatSql(sql: string, dialect: SupportedDialect): string {
  const tokens = tokenize(sql, dialect)
  const { keywords, functions } = dialectSets(dialect)
  const words = tokens.map((token, index): Token => {
    const upper = token.text.toUpperCase()
    const named = tokens[index - 1]?.text === '.' || tokens[index + 1]?.text === '.' || tokens[index - 1]?.text.toUpperCase() === 'AS'
    return token.kind === 'word' && keywords.has(upper) && !named && !(functions.has(upper) && tokens[index + 1]?.text === '(') ? { ...token, text: upper } : token
  })
  const statements: string[] = []
  for (let start = 0; start < words.length;) {
    let end = words.findIndex((token, index) => index >= start && token.text === ';')
    if (end < 0)
      end = words.length
    // A routine has statements of its own inside. Those stay as they were written.
    const part = words.slice(start, end)
    if (part[0]?.text === 'CREATE' && part.some(token => /^(?:FUNCTION|PROCEDURE|TRIGGER)$/i.test(token.text)))
      return sql
    const semicolon = end < words.length ? ';' : ''
    if (part.length)
      statements.push(layout(part, sql) + semicolon)
    start = end + 1
  }
  const formatted = statements.join('\n\n') + (sql.endsWith('\n') ? '\n' : '')
  const key = (list: Token[]): string => list.map(token => token.kind === 'word' ? token.text.toUpperCase() : token.text).join('\n')
  return key(tokenize(formatted, dialect)) === key(tokens.filter((token, index) => token.text !== ';' || (index > 0 && tokens[index - 1]!.text !== ';'))) ? formatted : sql
}

interface Section { clause: string, body: Token[] }

function layout(tokens: Token[], sql: string, indent = ''): string {
  const sections: Section[] = [{ clause: '', body: [] }]
  for (let index = 0, depth = 0; index < tokens.length;) {
    const { text } = tokens[index]!
    const clause = depth === 0 && !(text === 'SET' && sections.at(-1)!.clause.startsWith('ON ')) ? CLAUSES.find(words => words.every((word, at) => tokens[index + at]?.kind === 'word' && tokens[index + at]!.text === word)) : undefined
    if (clause) {
      sections.push({ clause: clause.join(' '), body: [] })
      index += clause.length
      continue
    }
    if (text === '(')
      depth++
    else if (text === ')')
      depth--
    sections.at(-1)!.body.push(tokens[index++]!)
  }
  return sections.filter(section => section.clause || section.body.length).map(({ clause, body }) => {
    const single = inline(body)
    const line = `${indent}${clause}${clause && single ? ' ' : ''}${single}`
    const parts = LISTS.has(clause) ? split(body, ',') : CONDITIONS.has(clause) ? splitConditions(body) : [body]
    const simple = !body.some(token => token.kind === 'comment') && !hasQuery(body)
    if (simple && line.length <= WIDTH)
      return line
    if (parts.length === 1 && parts[0] === body)
      return `${indent}${clause}${clause && body.length ? ' ' : ''}${block(body, sql, indent)}`
    const inner = indent + INDENT
    if (CONDITIONS.has(clause) && parts.length === 1)
      return `${indent}${clause} ${block(body, sql, indent)}`
    if (CONDITIONS.has(clause))
      return `${indent}${clause} ${parts.map(part => block(part, sql, inner)).join(`\n${inner}`)}`
    return `${indent}${clause}\n${parts.map((part, at) => `${inner}${block(at < parts.length - 1 ? [...part, { kind: 'symbol', text: ',', from: 0, to: 0 }] : part, sql, inner)}`).join('\n')}`
  }).join('\n')
}

const hasQuery = (tokens: Token[]): boolean => tokens.some((token, index) => token.text === '(' && (tokens[index + 1]?.text === 'SELECT' || tokens[index + 1]?.text === 'WITH'))

/** One part, with the queries nested in it on lines of their own. */
function block(tokens: Token[], sql: string, indent: string): string {
  let out = ''
  let run: Token[] = []
  const flush = (next?: Token): void => {
    if (run.length)
      out += (out && !out.endsWith('\n') && needsSpace(lastOf(out), run[0]!) ? ' ' : '') + inline(run, next)
    run = []
  }
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!
    if (token.kind === 'comment' && !token.text.startsWith('/*')) {
      run.push(token)
      flush()
      out += index < tokens.length - 1 ? `\n${indent}` : ''
    }
    else if (token.text === '(' && (tokens[index + 1]?.text === 'SELECT' || tokens[index + 1]?.text === 'WITH')) {
      let depth = 1
      let end = index + 1
      for (; end < tokens.length && depth > 0; end++)
        depth += tokens[end]!.text === '(' ? 1 : tokens[end]!.text === ')' ? -1 : 0
      run.push(token)
      flush()
      const body = tokens.slice(index + 1, depth === 0 ? end - 1 : end)
      out += `\n${layout(body, sql, indent + INDENT)}\n${indent}${depth === 0 ? ')' : ''}`
      index = end - 1
    }
    else {
      run.push(token)
    }
  }
  flush()
  return out
}

const lastOf = (text: string): Token => ({ kind: 'symbol', text: text.at(-1)!, from: 0, to: 0 })

function split(tokens: Token[], at: string): Token[][] {
  const parts: Token[][] = [[]]
  let depth = 0
  for (const token of tokens) {
    depth += token.text === '(' ? 1 : token.text === ')' ? -1 : 0
    if (depth === 0 && token.text === at)
      parts.push([])
    else
      parts.at(-1)!.push(token)
  }
  return parts
}

/** `AND` and `OR` start their line. The `AND` of a `BETWEEN` does not. */
function splitConditions(tokens: Token[]): Token[][] {
  const parts: Token[][] = [[]]
  let depth = 0
  let between = false
  let cases = 0
  for (const token of tokens) {
    depth += token.text === '(' ? 1 : token.text === ')' ? -1 : 0
    cases += token.text === 'CASE' ? 1 : token.text === 'END' ? -1 : 0
    if (token.text === 'BETWEEN')
      between = true
    if (depth === 0 && cases === 0 && (token.text === 'OR' || token.text === 'AND') && !(token.text === 'AND' && between))
      parts.push([])
    if (token.text === 'AND')
      between = false
    parts.at(-1)!.push(token)
  }
  return parts
}

function inline(tokens: Token[], _next?: Token): string {
  return tokens.map((token, index) => index && needsSpace(tokens[index - 1]!, token, tokens[index - 2]) ? ` ${token.text}` : token.text).join('')
}

const OPERANDS_BEFORE_SIGN = new Set(['word', 'name', 'string', 'number'])

function needsSpace(before: Token, token: Token, earlier?: Token): boolean {
  if (/^[,;).\]]$/.test(token.text) || token.text === '::' || token.text === '[')
    return false
  if (/^[([.]$/.test(before.text) || before.text === '::')
    return false
  if (token.text === '(')
    return !(before.kind === 'word' || before.kind === 'name') || (before.kind === 'word' && before.text === before.text.toUpperCase() && /^(?:AND|OR|NOT|IN|AS|ON|USING|VALUES|EXISTS|WHEN|THEN|ELSE|BETWEEN|LIKE|FROM|JOIN|OVER|KEY|ALL|DISTINCT|BY|INTO|CHECK|FILTER|WHERE|SELECT|SET|UNION)$/.test(before.text))
  // A sign belongs to its number: `= -1`, but `a - 1`.
  if ((before.text === '-' || before.text === '+') && !(earlier && (OPERANDS_BEFORE_SIGN.has(earlier.kind) || earlier.text === ')')))
    return false
  return true
}
