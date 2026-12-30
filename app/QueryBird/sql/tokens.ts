import type { SupportedDialect } from 'bun-query-builder/inspect'

export type TokenKind = 'word' | 'name' | 'string' | 'number' | 'comment' | 'symbol'
/** `name` is a quoted identifier, `word` an identifier or keyword without quotes. */
export interface Token { kind: TokenKind, text: string, from: number, to: number }

const SYMBOLS = /^(?:->>|#>>|<=>|!~~\*|!~\*|->|#>|<@|@>|\|\||::|:=|<=|>=|<>|!=|==|&&|<<|>>|~\*|!~|\?\||\?&|[\s\S])/
const OPERATOR_START = /^(?::[:=]|[@?][^\p{L}_@]|[@?:$]$)/u
const WHITESPACE = /\s/

const RULES_MYSQL: [TokenKind, RegExp][] = [
  ['comment', /--(?=\s|$)[^\n]*|#[^\n]*/y],
  ['string', /(?:[xbn]|_\w+\s*)?'(?:[^'\\]|\\[\s\S]|'')*(?:'|$)|"(?:[^"\\]|\\[\s\S]|"")*(?:"|$)/iy],
  ['name', /`(?:[^`]|``)*(?:`|$)/y],
  ['number', /0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy],
  ['word', /[\p{L}_@:$?][\p{L}\p{N}_$]*/uy],
]
const RULES_POSTGRES: [TokenKind, RegExp][] = [
  ['comment', /--[^\n]*/y],
  ['string', /\$(\w*)\$[\s\S]*?(?:\$\1\$|$)/y],
  ['string', /E'(?:[^'\\]|\\[\s\S]|'')*(?:'|$)/iy],
  ['string', /[xbn]?'(?:[^']|'')*(?:'|$)/iy],
  ['name', /"(?:[^"]|"")*(?:"|$)/y],
  ['number', /0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy],
  ['word', /[\p{L}_@:$?][\p{L}\p{N}_$]*/uy],
]
const RULES_SQLITE: [TokenKind, RegExp][] = [
  ['comment', /--[^\n]*/y],
  ['string', /[xbn]?'(?:[^']|'')*(?:'|$)/iy],
  ['name', /"(?:[^"]|"")*(?:"|$)|`(?:[^`]|``)*(?:`|$)|\[[^\]]*(?:\]|$)/y],
  ['number', /0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy],
  ['word', /[\p{L}_@:$?][\p{L}\p{N}_$]*/uy],
]

/**
 * SQL cut into words for the editor: colouring in what may come next, and
 * laying a statement out. What a script may do to a database is decided by
 * `scanStatements`, never from these.
 */
export function tokenize(sql: string, dialect: SupportedDialect): Token[] {
  const mysql = dialect === 'mysql' || dialect === 'singlestore' || dialect === 'vitess'
  const postgres = dialect === 'postgres'
  const rules = mysql ? RULES_MYSQL : postgres ? RULES_POSTGRES : RULES_SQLITE
  const tokens: Token[] = []
  let at = 0
  next: while (at < sql.length) {
    const char = sql[at]!
    if (WHITESPACE.test(char)) {
      at++
      continue
    }
    if (sql.startsWith('/*', at)) {
      const to = endOfBlockComment(sql, at, postgres)
      tokens.push({ kind: 'comment', text: sql.slice(at, to), from: at, to })
      at = to
      continue
    }
    // `::` and `:=` are operators; `:name` is a placeholder.
    if (!OPERATOR_START.test(sql.slice(at, at + 2))) {
      for (const [kind, rule] of rules) {
        rule.lastIndex = at
        const text = rule.exec(sql)?.[0]
        if (text) {
          tokens.push({ kind, text, from: at, to: at + text.length })
          at += text.length
          continue next
        }
      }
    }
    const text = SYMBOLS.exec(sql.slice(at, at + 4))![0]
    tokens.push({ kind: 'symbol', text, from: at, to: at + text.length })
    at += text.length
  }
  return tokens
}

function endOfBlockComment(sql: string, from: number, nests: boolean): number {
  let depth = 1
  for (let at = from + 2; at < sql.length; at++) {
    if (sql.startsWith('*/', at)) {
      at++
      if (--depth === 0)
        return at + 1
    }
    else if (nests && sql.startsWith('/*', at)) {
      depth++
      at++
    }
  }
  return sql.length
}

/** An identifier as the catalog spells it. */
export function nameOf(token: Token): string {
  if (token.kind !== 'name')
    return token.text
  const close = token.text[0] === '[' ? ']' : token.text[0]!
  const inner = token.text.slice(1, token.text.endsWith(close) && token.text.length > 1 ? -1 : undefined)
  return close === ']' ? inner : inner.replaceAll(close + close, close)
}
