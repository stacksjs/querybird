export interface ExplainNode {
  id: string
  depth: number
  label: string
  relation: string
  detail: string
  cost: number | null
  rows: number | null
  sharePct: number
  warn: boolean
}

export interface ExplainPayload {
  format?: string
  raw?: unknown
  columns?: { name: string }[]
  rows?: unknown[][]
}

function walkPostgresNode(
  node: Record<string, unknown>,
  depth: number,
  out: Array<Omit<ExplainNode, 'sharePct'>>,
): void {
  const nodeType = String(node['Node Type'] ?? 'Step')
  const relation = String(node['Relation Name'] ?? node['Index Name'] ?? '')
  const totalCost = typeof node['Total Cost'] === 'number' ? node['Total Cost'] : null
  const planRows = typeof node['Plan Rows'] === 'number' ? node['Plan Rows'] : null
  const filter = typeof node.Filter === 'string' ? node.Filter : typeof node['Index Cond'] === 'string' ? node['Index Cond'] : ''
  const sortMethod = typeof node['Sort Method'] === 'string' ? node['Sort Method'] : ''
  const warn = /seq scan/i.test(nodeType) || /external/i.test(sortMethod)
  out.push({
    id: `pg-${out.length}`,
    depth,
    label: nodeType,
    relation,
    detail: [filter, sortMethod].filter(Boolean).join(' · ').slice(0, 120),
    cost: totalCost,
    rows: planRows,
    warn,
  })
  const children = Array.isArray(node.Plans) ? node.Plans : []
  for (const child of children) {
    if (child && typeof child === 'object')
      walkPostgresNode(child as Record<string, unknown>, depth + 1, out)
  }
}

function walkMysqlBlock(
  obj: Record<string, unknown>,
  depth: number,
  out: Array<Omit<ExplainNode, 'sharePct'>>,
): void {
  if (obj.table && typeof obj.table === 'object') {
    const t = obj.table as Record<string, unknown>
    const access = String(t.access_type ?? 'scan')
    const costInfo = (t.cost_info && typeof t.cost_info === 'object') ? t.cost_info as Record<string, unknown> : {}
    const costNum = Number(costInfo.eval_cost ?? costInfo.read_cost ?? Number.NaN)
    const rowsNum = Number(t.rows_examined_per_scan ?? t.rows_produced_per_join ?? Number.NaN)
    const warn = access.toUpperCase() === 'ALL' || Boolean(t.using_temporary_table) || Boolean(t.using_filesort)
    const notes: string[] = []
    if (t.key)
      notes.push(`key: ${String(t.key)}`)
    if (t.using_filesort)
      notes.push('filesort')
    if (t.using_temporary_table)
      notes.push('temporary')
    out.push({
      id: `my-${out.length}`,
      depth,
      label: `Table scan (${access})`,
      relation: String(t.table_name ?? ''),
      detail: notes.join(' · '),
      cost: Number.isFinite(costNum) ? costNum : null,
      rows: Number.isFinite(rowsNum) ? rowsNum : null,
      warn,
    })
  }
  if (Array.isArray(obj.nested_loop)) {
    for (const item of obj.nested_loop) {
      if (item && typeof item === 'object')
        walkMysqlBlock(item as Record<string, unknown>, depth + 1, out)
    }
  }
  for (const key of ['ordering_operation', 'grouping_operation', 'duplicates_removal', 'query_block']) {
    if (obj[key] && typeof obj[key] === 'object') {
      const child = obj[key] as Record<string, unknown>
      if (key !== 'query_block') {
        const warn = Boolean(child.using_filesort || child.using_temporary_table)
        out.push({
          id: `my-${out.length}`,
          depth,
          label: key.replace(/_/g, ' '),
          relation: '',
          detail: [child.using_filesort ? 'filesort' : '', child.using_temporary_table ? 'temporary' : ''].filter(Boolean).join(' · '),
          cost: null,
          rows: null,
          warn,
        })
      }
      walkMysqlBlock(child, key === 'query_block' ? depth : depth + 1, out)
    }
  }
}

/** Parses Postgres JSON, MySQL JSON, or SQLite EXPLAIN QUERY PLAN results into visual plan nodes. */
export function parseExplainNodes(plan: ExplainPayload | null | undefined): ExplainNode[] {
  if (!plan)
    return []

  if (plan.format === 'table' && Array.isArray(plan.rows) && plan.rows.length) {
    const colNames = (plan.columns ?? []).map(c => c.name.toLowerCase())
    const idIdx = colNames.indexOf('id')
    const parentIdx = colNames.indexOf('parent')
    const detailIdx = colNames.indexOf('detail')
    const depthById = new Map<string, number>()
    return plan.rows.map((row, idx) => {
      const id = idIdx >= 0 ? String(row[idIdx] ?? idx) : String(idx)
      const parent = parentIdx >= 0 ? String(row[parentIdx] ?? '0') : '0'
      const depth = parent !== '0' && depthById.has(parent) ? (depthById.get(parent)! + 1) : 0
      depthById.set(id, depth)
      const text = detailIdx >= 0
        ? String(row[detailIdx] ?? '')
        : row.map(c => c === null ? 'NULL' : String(c)).join(' | ')
      const warn = /\bSCAN\b(?![^\n]*USING\s+(?:COVERING\s+)?INDEX)/i.test(text) || /USE TEMP B-TREE/i.test(text)
      return {
        id: `sq-${idx}`,
        depth,
        label: text,
        relation: '',
        detail: '',
        cost: null,
        rows: null,
        sharePct: warn ? 100 : 35,
        warn,
      }
    })
  }

  let parsed: unknown = plan.raw
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    }
    catch {
      return []
    }
  }

  const rawNodes: Array<Omit<ExplainNode, 'sharePct'>> = []
  // PostgreSQL EXPLAIN (FORMAT JSON) returns [{ Plan: { ... } }]
  const pgRoot = Array.isArray(parsed) && parsed[0] && typeof parsed[0] === 'object'
    ? (parsed[0] as Record<string, unknown>).Plan
    : (parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).Plan : null)
  if (pgRoot && typeof pgRoot === 'object') {
    walkPostgresNode(pgRoot as Record<string, unknown>, 0, rawNodes)
  }
  else if (parsed && typeof parsed === 'object' && 'query_block' in parsed) {
    walkMysqlBlock(parsed as Record<string, unknown>, 0, rawNodes)
  }

  if (!rawNodes.length)
    return []
  const maxCost = rawNodes.reduce((max, n) => Math.max(max, n.cost ?? 0), 0)
  return rawNodes.map(node => ({
    ...node,
    sharePct: maxCost > 0 && node.cost !== null ? Math.max(6, Math.round((node.cost / maxCost) * 100)) : (node.warn ? 80 : 30),
  }))
}
