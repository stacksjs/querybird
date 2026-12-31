import type { SupportedDialect } from 'bun-query-builder/inspect'
import { quoteValue } from './select'
import { tokenize } from './tokens'

export interface VariableSpan {
  name: string
  from: number
  to: number
}

const COLON_VAR = /^:([a-z_][a-z0-9_]*)$/i
const DOLLAR_VAR = /^\$[1-9]\d*$/
const QUESTION_NUM_VAR = /^\?[1-9]\d*$/
const WORD_VAR = /^[a-z_][a-z0-9_]*$/i
const SAFE_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/

/** Formats a placeholder display label (`:status`, `$1`, `?1`). */
export function variableLabel(name: string): string {
  return name.startsWith('$') || name.startsWith('?') ? name : `:${name}`
}

/** Finds `:name`, `{{name}}`, `$1`, and positional `?` placeholders outside SQL strings, comments, quoted names, and `::type` casts. */
export function findVariableSpans(sql: string, dialect: SupportedDialect): VariableSpan[] {
  const tokens = tokenize(sql, dialect)
  const spans: VariableSpan[] = []
  let positionalIndex = 0
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind === 'word') {
      const colonMatch = COLON_VAR.exec(tok.text)
      if (colonMatch) {
        const prev = tokens[i - 1]
        if (prev?.kind === 'symbol' && prev.text === ':' && prev.to === tok.from)
          continue
        spans.push({ name: colonMatch[1]!, from: tok.from, to: tok.to })
        continue
      }
      if (DOLLAR_VAR.test(tok.text)) {
        spans.push({ name: tok.text, from: tok.from, to: tok.to })
        continue
      }
      if (dialect !== 'postgres' && QUESTION_NUM_VAR.test(tok.text)) {
        spans.push({ name: tok.text, from: tok.from, to: tok.to })
        continue
      }
      continue
    }
    if (dialect !== 'postgres' && tok.kind === 'symbol' && tok.text === '?') {
      spans.push({ name: `?${++positionalIndex}`, from: tok.from, to: tok.to })
      continue
    }
    if (
      tok.kind === 'symbol'
      && tok.text === '{'
      && i + 4 < tokens.length
      && tokens[i + 1]!.kind === 'symbol'
      && tokens[i + 1]!.text === '{'
      && tokens[i + 1]!.from === tok.to
      && tokens[i + 2]!.kind === 'word'
      && WORD_VAR.test(tokens[i + 2]!.text)
      && tokens[i + 3]!.kind === 'symbol'
      && tokens[i + 3]!.text === '}'
      && tokens[i + 4]!.kind === 'symbol'
      && tokens[i + 4]!.text === '}'
      && tokens[i + 4]!.from === tokens[i + 3]!.to
    ) {
      spans.push({ name: tokens[i + 2]!.text, from: tok.from, to: tokens[i + 4]!.to })
      i += 4
    }
  }
  return spans
}

/** Ordered unique variable names present in a SQL snippet. */
export function extractVariables(sql: string, dialect: SupportedDialect): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const span of findVariableSpans(sql, dialect)) {
    if (!seen.has(span.name)) {
      seen.add(span.name)
      names.push(span.name)
    }
  }
  return names
}

/** Formats a user-supplied parameter value as a safe SQL literal for the dialect. */
export function formatVariableValue(value: string | null | undefined, dialect: SupportedDialect): string {
  if (value === null || value === undefined)
    return 'NULL'
  const trimmed = value.trim()
  if (trimmed.toUpperCase() === 'NULL')
    return 'NULL'
  if (SAFE_NUMBER.test(trimmed))
    return trimmed
  return quoteValue(value, dialect)
}

/** Substitutes named (`:name`, `{{name}}`) and positional (`$1`, `?`) placeholders safely using dialect-aware quoting. */
export function substituteVariables(sql: string, values: Record<string, string | null | undefined>, dialect: SupportedDialect): string {
  const spans = findVariableSpans(sql, dialect)
  if (!spans.length)
    return sql
  let out = ''
  let cursor = 0
  for (const span of spans) {
    out += sql.slice(cursor, span.from)
    out += formatVariableValue(values[span.name], dialect)
    cursor = span.to
  }
  out += sql.slice(cursor)
  return out
}
