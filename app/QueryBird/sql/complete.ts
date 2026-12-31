import type { Catalog, CatalogTable, SupportedDialect } from 'bun-query-builder/inspect'
import type { Token } from './tokens'
import { quoteName } from './select'
import { snippetsFor } from './snippets'
import { nameOf, tokenize } from './tokens'
import { functionsOf, keywordsOf, NOT_ALIASES } from './words'

export interface Suggestion { label: string, insert?: string, detail?: string, kind: 'table' | 'view' | 'column' | 'keyword' | 'function' | 'schema' | 'join', boost?: number }
/** What fits at the caret. `from` is where the word being typed starts. */
export interface Completion { from: number, items: Suggestion[] }
/** Minimal Stacks model relation metadata so SQL joins autocomplete even without DB foreign keys. */
export interface ModelRelationHint {
  table: string
  primaryKey?: string
  relationships: readonly { kind: string, target: string, targetTable: string, foreignKey?: string }[]
}

/** A table named in the statement, under the name the statement calls it. */
interface Source { called: string, table: CatalogTable | undefined, columns: string[] }

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const TABLE_WORDS = new Set(['FROM', 'JOIN', 'INTO', 'UPDATE', 'TABLE', 'DESCRIBE', 'TRUNCATE', 'STRAIGHT_JOIN'])
/** The words that decide what kind of name comes next. */
const CLAUSES = new Set([...TABLE_WORDS, 'SELECT', 'WHERE', 'ON', 'USING', 'BY', 'HAVING', 'SET', 'VALUES', 'LIMIT', 'OFFSET', 'RETURNING', 'AND', 'OR', 'WHEN', 'THEN', 'ELSE', 'NOT', 'CASE', 'DISTINCT'])

interface CatalogIndex {
  byName: Map<string, CatalogTable[]>
  bySchema: Map<string, CatalogTable[]>
  colMaps: WeakMap<CatalogTable, Map<string, CatalogTable['columns'][number]>>
  tableItemsByMode: Map<string, Suggestion[]>
  customRoutines: Suggestion[]
}

const CATALOG_INDEX = new WeakMap<Catalog, CatalogIndex>()
const KEYWORD_SUGGESTIONS = new Map<SupportedDialect, Suggestion[]>()
const FUNCTION_SUGGESTIONS = new Map<SupportedDialect, Suggestion[]>()

function indexOfCatalog(catalog: Catalog | null): CatalogIndex | null {
  if (!catalog)
    return null
  const existing = CATALOG_INDEX.get(catalog)
  if (existing)
    return existing
  const byName = new Map<string, CatalogTable[]>()
  const bySchema = new Map<string, CatalogTable[]>()
  const colMaps = new WeakMap<CatalogTable, Map<string, CatalogTable['columns'][number]>>()
  for (const table of catalog.tables) {
    const key = table.name.toLowerCase()
    const list = byName.get(key)
    if (list) list.push(table)
    else byName.set(key, [table])
    const sKey = (table.schema ?? '').toLowerCase()
    const sList = bySchema.get(sKey)
    if (sList) sList.push(table)
    else bySchema.set(sKey, [table])
    const cols = new Map<string, CatalogTable['columns'][number]>()
    for (const col of table.columns)
      cols.set(col.name, col)
    colMaps.set(table, cols)
  }
  const customRoutines = catalog.routines.length
    ? [...new Set(catalog.routines.filter(({ kind }) => kind !== 'procedure').map(routine => routine.name))]
        .map((label): Suggestion => ({ label, insert: `${label}(`, kind: 'function', boost: -10 }))
    : []
  const built: CatalogIndex = { byName, bySchema, colMaps, tableItemsByMode: new Map(), customRoutines }
  CATALOG_INDEX.set(catalog, built)
  return built
}

function keywordItemsFor(dialect: SupportedDialect): Suggestion[] {
  let cached = KEYWORD_SUGGESTIONS.get(dialect)
  if (!cached) {
    cached = keywordsOf(dialect).map((label): Suggestion => ({ label, kind: 'keyword', boost: -20 }))
    KEYWORD_SUGGESTIONS.set(dialect, cached)
  }
  return cached
}

function functionItemsFor(dialect: SupportedDialect): Suggestion[] {
  let cached = FUNCTION_SUGGESTIONS.get(dialect)
  if (!cached) {
    cached = functionsOf(dialect).map((label): Suggestion => ({ label, insert: `${label}(`, kind: 'function', boost: -10 }))
    FUNCTION_SUGGESTIONS.set(dialect, cached)
  }
  return cached
}

/** What may come next at `offset`, or null inside a comment, a string or a number. */
export function complete(sql: string, offset: number, catalog: Catalog | null, dialect: SupportedDialect, models?: readonly ModelRelationHint[]): Completion | null {
  const all = tokenize(sql, dialect)
  const inside = all.find(token => token.from < offset && offset <= token.to && token.kind !== 'symbol')
  if (inside && (inside.kind === 'number' || (inside.kind !== 'word' && inside.kind !== 'name' && offset < inside.to) || (inside.kind === 'comment' && inside.text.startsWith('--'))))
    return null
  const typed = inside && (inside.kind === 'word' || inside.kind === 'name') ? inside : undefined
  const from = typed?.from ?? offset

  const tokens = all.filter(token => token.kind !== 'comment')
  const before = tokens.filter(token => token.to <= from)
  const start = before.findLastIndex(token => token.text === ';') + 1
  const rest = tokens.findIndex(token => token.from >= from && token.text === ';')
  const statement = tokens.slice(start, rest < 0 ? undefined : rest).filter(token => token !== typed)
  const left = before.slice(start)
  const tables = catalog?.tables ?? []
  const catIdx = indexOfCatalog(catalog)
  const sources = sourcesOf(statement, catalog, catIdx)
  const name = (text: string): string => needsQuotes(text, dialect) || typed?.kind === 'name' ? quoteName(text, dialect) : text
  const columnsOf = (source: Source, qualified = false): Suggestion[] => {
    const colMap = source.table ? catIdx?.colMaps.get(source.table) : undefined
    return source.columns.map((column, index): Suggestion => {
      const known = colMap ? colMap.get(column) : source.table?.columns.find(candidate => candidate.name === column)
      const prefix = qualified ? `${name(source.called)}.` : ''
      return { label: `${qualified ? `${source.called}.` : ''}${column}`, insert: prefix + name(column), detail: [known?.type, qualified ? undefined : source.called].filter(Boolean).join('  '), kind: 'column', boost: 30 - Math.min(index, 20) / 10 }
    })
  }

  if (left.at(-1)?.text === '.') {
    const qualifier = left.at(-2)
    if (!qualifier || qualifier.kind === 'symbol')
      return null
    const qName = nameOf(qualifier)
    const source = sources.find(({ called, columns }) => same(called, qName) && columns.length)
    const everything: Suggestion = { label: '*', kind: 'column', boost: -5 }
    if (source)
      return { from, items: [...columnsOf(source), everything] }
    const inSchema = catIdx?.bySchema.get(qName.toLowerCase()) ?? []
    if (inSchema.length)
      return { from, items: inSchema.map(table => tableItem(table, name(table.name))) }
    // The table may not be in the query yet: `select orders.` comes before `from orders`.
    const named = (catIdx?.byName.get(qName.toLowerCase()) ?? []).find(table => inPath(table, catalog))
    return { from, items: named ? columnsOf({ called: named.name, table: named, columns: named.columns.map(column => column.name) }).concat(everything) : [] }
  }

  const clause = clauseAt(left)
  const tableItems = (): Suggestion[] => {
    if (!catalog || !catIdx)
      return []
    const modeKey = `${dialect}:${typed?.kind === 'name' ? 'q' : 'p'}`
    let cached = catIdx.tableItemsByMode.get(modeKey)
    if (!cached) {
      const items = tables.map(table => tableItem(table, inPath(table, catalog) ? name(table.name) : `${name(table.schema)}.${name(table.name)}`, inPath(table, catalog) ? 20 : 0))
      const schemas = (catalog.schemas ?? []).filter(schema => schema !== catalog.schema).map((schema): Suggestion => ({ label: schema, insert: name(schema), detail: 'schema', kind: 'schema', boost: -10 }))
      cached = [...items, ...schemas]
      catIdx.tableItemsByMode.set(modeKey, cached)
    }
    return cached
  }
  const keywords = keywordItemsFor(dialect)

  if (clause.expects === 'table') {
    const named = sources.filter(source => !source.table && source.columns.length).map((source): Suggestion => ({ label: source.called, insert: name(source.called), detail: 'in this query', kind: 'table', boost: 25 }))
    return { from, items: [...(clause.word === 'JOIN' ? joinsTo(sources, tables, name, models) : []), ...named, ...tableItems(), ...(clause.word === 'FROM' ? keywords : [])] }
  }

  const several = sources.length > 1
  const seenCols = new Set<string>()
  const repeated = new Set<string>()
  if (several) {
    for (const s of sources) {
      for (const col of s.columns) {
        if (seenCols.has(col)) repeated.add(col)
        else seenCols.add(col)
      }
    }
  }
  const columns = sources.flatMap(source => columnsOf(source).map((item): Suggestion => several && repeated.has(item.label)
    ? { ...item, label: `${source.called}.${item.label}`, insert: `${name(source.called)}.${item.insert}`, detail: item.detail?.split('  ')[0] }
    : item))
  const conditions = clause.word === 'ON' ? conditionsBetween(sources, name, models) : []
  const aliases = several ? sources.map((source): Suggestion => ({ label: source.called, insert: name(source.called), detail: source.table?.name, kind: 'table', boost: 5 })) : []
  const customRoutines = catIdx?.customRoutines ?? []
  const routines = customRoutines.length ? [...functionItemsFor(dialect), ...customRoutines] : functionItemsFor(dialect)
  const snippets = clause.word ? [] : snippetsFor(dialect)
  return { from, items: [...conditions, ...columns, ...aliases, ...(clause.word ? [] : tableItems().map(item => ({ ...item, boost: -25 }))), ...snippets, ...routines, ...keywords] }
}

function tableItem(table: CatalogTable, insert: string, boost = 20): Suggestion {
  return { label: table.name, insert, detail: table.schema, kind: table.kind === 'table' ? 'table' : 'view', boost }
}

const inPath = (table: CatalogTable, catalog: Catalog | null): boolean => !catalog?.schema || table.schema === catalog.schema

/** Whether a table is expected, judged from the last clause that is still open. */
function clauseAt(left: Token[]): { word: string, expects: 'table' | 'column' } {
  let depth = 0
  for (let index = left.length - 1; index >= 0; index--) {
    const { text, kind } = left[index]!
    if (text === ')')
      depth++
    else if (text === '(')
      depth = Math.max(0, depth - 1)
    const word = text.toUpperCase()
    if (kind !== 'word' || depth > 0 || !CLAUSES.has(word))
      continue
    if (!TABLE_WORDS.has(word))
      return { word, expects: 'column' }
    // Straight after the word, or after a comma in the list it opened. `INSERT INTO t (` is past it.
    const last = left.at(-1)!
    const expectsTable = index === left.length - 1 || (last.text === ',' && !left.slice(index).some(token => token.text === '('))
    return { word, expects: expectsTable ? 'table' : 'column' }
  }
  return { word: '', expects: 'column' }
}

/** Every table a statement reads or writes, and the queries it names itself. */
function sourcesOf(tokens: Token[], catalog: Catalog | null, catIdx: CatalogIndex | null): Source[] {
  const sources: Source[] = []
  const queries = new Map<string, string[]>()
  const isName = (token: Token | undefined): token is Token => token?.kind === 'name' || (token?.kind === 'word' && !NOT_ALIASES.has(token.text.toUpperCase()))
  for (let index = 0; index < tokens.length; index++) {
    const word = tokens[index]!.kind === 'word' ? tokens[index]!.text.toUpperCase() : tokens[index]!.text
    // `name AS (SELECT a, b` and `name (a, b) AS (`
    if (word === 'AS' && tokens[index + 1]?.text === '(' && index > 0) {
      const list = tokens[index - 1]!.text === ')' ? tokens.findLastIndex((token, at) => at < index && token.text === '(') : -1
      const owner = tokens[list > 0 ? list - 1 : index - 1]
      if (isName(owner))
        queries.set(nameOf(owner).toLowerCase(), list > 0 ? tokens.slice(list + 1, index - 1).filter(isName).map(nameOf) : outputOf(tokens, index + 2))
      continue
    }
    if (!TABLE_WORDS.has(word))
      continue
    let at = index + 1
    while (true) {
      while (tokens[at]?.kind === 'word' && ['ONLY', 'LATERAL', 'IF', 'NOT', 'EXISTS'].includes(tokens[at]!.text.toUpperCase()))
        at++
      if (tokens[at]?.text === '(') {
        const inner = at + 1
        at = closing(tokens, at) + 1
        if (tokens[at]?.text.toUpperCase() === 'AS')
          at++
        if (isName(tokens[at]))
          sources.push({ called: nameOf(tokens[at++]!), table: undefined, columns: outputOf(tokens, inner) })
      }
      else if (isName(tokens[at])) {
        const parts = [nameOf(tokens[at++]!)]
        while (tokens[at]?.text === '.' && isName(tokens[at + 1])) {
          parts.push(nameOf(tokens[at + 1]!))
          at += 2
        }
        const table = findTable(parts, catalog, catIdx)
        if (tokens[at]?.text.toUpperCase() === 'AS')
          at++
        const alias = isName(tokens[at]) ? nameOf(tokens[at++]!) : undefined
        const own = parts.length === 1 ? queries.get(parts[0]!.toLowerCase()) : undefined
        sources.push({ called: alias ?? parts.at(-1)!, table: own ? undefined : table, columns: own ?? table?.columns.map(column => column.name) ?? [] })
      }
      else {
        break
      }
      if (word !== 'FROM' || tokens[at]?.text !== ',')
        break
      at++
    }
  }
  // Offered where a table is expected, before the query mentions them.
  for (const [called, columns] of queries) {
    if (!sources.some(source => same(source.called, called)))
      sources.push({ called, table: undefined, columns: columns.length ? columns : ['*'] })
  }
  return sources.filter(source => !(source.columns.length === 1 && source.columns[0] === '*') || queries.has(source.called.toLowerCase()))
}

function findTable(parts: string[], catalog: Catalog | null, catIdx: CatalogIndex | null): CatalogTable | undefined {
  const [schema, name] = parts.length > 1 ? parts.slice(-2) : [undefined, parts[0]]
  const candidates = catIdx?.byName.get((name ?? '').toLowerCase()) ?? []
  const named = schema ? candidates.filter(table => same(table.schema, schema)) : candidates
  return named.find(table => table.schema === catalog?.schema) ?? named[0]
}

function closing(tokens: Token[], open: number): number {
  let depth = 0
  for (let index = open; index < tokens.length; index++) {
    if (tokens[index]!.text === '(')
      depth++
    else if (tokens[index]!.text === ')' && --depth === 0)
      return index
  }
  return tokens.length
}

/** The names a nested `SELECT` gives its columns. A `*` or an unnamed expression is left out. */
function outputOf(tokens: Token[], start: number): string[] {
  if (tokens[start]?.text.toUpperCase() !== 'SELECT')
    return []
  const names: string[] = []
  let last: Token | undefined
  for (let index = start + 1, depth = 0; index <= tokens.length; index++) {
    const token = tokens[index]
    const ends = !token || (depth === 0 && (token.text === ',' || token.text === ')' || token.text.toUpperCase() === 'FROM'))
    if (ends) {
      if (last && (last.kind === 'word' || last.kind === 'name'))
        names.push(nameOf(last))
      if (token?.text !== ',')
        return names
      last = undefined
      continue
    }
    if (token.text === '(')
      depth++
    else if (token.text === ')')
      depth--
    last = token
  }
  return names
}

type Named = (text: string) => string

/** Whole joins along foreign keys and Stacks model relations, in either direction, from the tables already there. */
function joinsTo(sources: Source[], tables: CatalogTable[], name: Named, models?: readonly ModelRelationHint[]): Suggestion[] {
  const joins: Suggestion[] = []
  const seen = new Set<string>()
  for (const source of sources) {
    if (!source.table)
      continue
    for (const table of tables) {
      if (sources.some(other => other.table === table))
        continue
      const targetSource: Source = { called: table.name, table, columns: [] }
      const fkCondition = keysBetween(source, targetSource, name)[0]
      if (fkCondition) {
        const key = `${table.name.toLowerCase()}:${fkCondition}`
        if (!seen.has(key)) {
          seen.add(key)
          joins.push({ label: `${table.name} ON ${fkCondition}`, insert: `${name(table.name)} ON ${fkCondition}`, kind: 'join', detail: 'foreign key', boost: 40 })
        }
        continue
      }
      const modelCondition = modelKeysBetween(source, targetSource, name, models)[0]
      if (modelCondition) {
        const key = `${table.name.toLowerCase()}:${modelCondition}`
        if (!seen.has(key)) {
          seen.add(key)
          joins.push({ label: `${table.name} ON ${modelCondition}`, insert: `${name(table.name)} ON ${modelCondition}`, kind: 'join', detail: 'model relation', boost: 38 })
        }
      }
    }
  }
  return joins
}

function conditionsBetween(sources: Source[], name: Named, models?: readonly ModelRelationHint[]): Suggestion[] {
  const newest = sources.at(-1)
  if (!newest)
    return []
  const seen = new Set<string>()
  const out: Suggestion[] = []
  for (const source of sources.slice(0, -1)) {
    for (const label of keysBetween(source, newest, name)) {
      if (!seen.has(label)) {
        seen.add(label)
        out.push({ label, kind: 'join', detail: 'foreign key', boost: 40 })
      }
    }
    for (const label of modelKeysBetween(source, newest, name, models)) {
      if (!seen.has(label)) {
        seen.add(label)
        out.push({ label, kind: 'join', detail: 'model relation', boost: 38 })
      }
    }
  }
  return out
}

function toSnake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
}

function modelKeysBetween(one: Source, other: Source, name: Named, models?: readonly ModelRelationHint[]): string[] {
  if (!models?.length || !one.table || !other.table)
    return []
  const results: string[] = []
  for (const [child, parent] of [[one, other], [other, one]] as const) {
    const childModel = models.find(m => same(m.table, child.table!.name))
    const parentModel = models.find(m => same(m.table, parent.table!.name))
    const parentPk = parentModel?.primaryKey ?? parent.table!.primaryKey[0] ?? 'id'
    for (const rel of childModel?.relationships ?? []) {
      if (rel.kind !== 'belongsTo' || !same(rel.targetTable, parent.table!.name))
        continue
      const fkCol = rel.foreignKey || `${toSnake(rel.target)}_id`
      if (child.table!.columns.some(col => same(col.name, fkCol)))
        results.push(`${name(child.called)}.${name(fkCol)} = ${name(parent.called)}.${name(parentPk)}`)
    }
    for (const rel of parentModel?.relationships ?? []) {
      if ((rel.kind !== 'hasMany' && rel.kind !== 'hasOne') || !same(rel.targetTable, child.table!.name))
        continue
      const fkCol = rel.foreignKey || `${toSnake(parent.table!.name.replace(/s$/, ''))}_id`
      if (child.table!.columns.some(col => same(col.name, fkCol))) {
        const expr = `${name(child.called)}.${name(fkCol)} = ${name(parent.called)}.${name(parentPk)}`
        if (!results.includes(expr))
          results.push(expr)
      }
    }
  }
  return results
}

function keysBetween(one: Source, other: Source, name: Named): string[] {
  return [[one, other], [other, one]].flatMap(([child, parent]) => (child!.table?.foreignKeys ?? [])
    .filter(key => parent!.table && same(key.table, parent!.table.name) && (!key.schema || same(key.schema, parent!.table.schema)))
    .map(key => key.columns.map((column, index) => `${name(child!.called)}.${name(column)} = ${name(parent!.called)}.${name(key.references[index] ?? parent!.table!.primaryKey[index] ?? 'id')}`).join(' AND ')))
}

const RESERVED = new Set([...keywordsOf('sqlite'), 'USER', 'GROUP', 'ORDER', 'RANK', 'ROWS', 'ROW', 'COLUMNS', 'SYSTEM'])

function needsQuotes(name: string, dialect: SupportedDialect): boolean {
  // PostgreSQL folds an unquoted name to small letters.
  return !(dialect === 'postgres' ? /^[a-z_][a-z\d_$]*$/ : /^[A-Z_][\w$]*$/i).test(name) || RESERVED.has(name.toUpperCase())
}
