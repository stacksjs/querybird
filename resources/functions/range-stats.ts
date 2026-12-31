import type { Cell, ResultColumn } from '../../app/QueryBird/engines/types'
import { cellText } from './cell-format'

export interface CellRangeSelection {
  from: { row: number, column: number }
  to: { row: number, column: number }
  rows: number
  columns: number
  keys: string[]
}

const NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
const MAX_SCAN_CELLS = 20_000
const MAX_DISTINCT = 5_000
const FMT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 })

/** Computes instant TablePlus/Excel-style summary metrics for a multi-cell grid selection. */
export function summarizeCellRange(
  rows: readonly Cell[][],
  columns: readonly ResultColumn[],
  range: CellRangeSelection | null | undefined,
): string {
  if (!range)
    return ''
  const totalCells = range.rows * range.columns
  if (totalCells <= 1 || !rows.length || !range.keys.length)
    return ''

  const rStart = Math.max(0, Math.min(range.from.row, range.to.row))
  const rEnd = Math.min(rows.length - 1, Math.max(range.from.row, range.to.row))
  const colIndices = range.keys.map(k => Number(k)).filter(idx => Number.isInteger(idx) && idx >= 0 && idx < columns.length)
  if (!colIndices.length || rEnd < rStart)
    return ''

  let scanned = 0
  let nonNull = 0
  let numericCount = 0
  let sum = 0
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  const distinct = new Set<string>()
  let distinctCapped = false

  outer: for (let r = rStart; r <= rEnd; r++) {
    const row = rows[r]!
    for (let k = 0; k < colIndices.length; k++) {
      if (scanned >= MAX_SCAN_CELLS)
        break outer
      scanned++
      const idx = colIndices[k]!
      const text = cellText(row[idx])
      if (text === null)
        continue
      nonNull++
      if (!distinctCapped) {
        distinct.add(text)
        if (distinct.size > MAX_DISTINCT)
          distinctCapped = true
      }
      if (NUMERIC_RE.test(text)) {
        const num = Number(text)
        if (Number.isFinite(num)) {
          numericCount++
          sum += num
          if (num < min)
            min = num
          if (num > max)
            max = num
        }
      }
    }
  }

  const parts: string[] = [
    `${totalCells.toLocaleString('en-US')} cells`,
  ]
  if (nonNull !== scanned)
    parts.push(`${nonNull.toLocaleString('en-US')} non-null`)
  parts.push(distinctCapped ? `${MAX_DISTINCT.toLocaleString('en-US')}+ distinct` : `${distinct.size.toLocaleString('en-US')} distinct`)
  if (numericCount > 0) {
    parts.push(`Sum ${FMT.format(sum)}`)
    parts.push(`Avg ${FMT.format(sum / numericCount)}`)
    parts.push(`Min ${FMT.format(min)}`)
    parts.push(`Max ${FMT.format(max)}`)
  }
  return parts.join(' · ')
}
