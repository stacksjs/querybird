import type { Cell, ResultColumn } from '../../app/QueryBird/engines/types'

export interface GridColumn { key: string, label: string, type: 'string' | 'number' | 'boolean' | 'date' | 'json', accessor: (row: Cell[]) => string | null }
export interface CellMeta { kind?: 'link' | 'binary' | 'empty' | 'edited' | 'deleted', title?: string }

export interface StagedOverlay {
  /** Returns the staged override value for a cell, or `undefined` when unchanged. */
  valueOf: (row: Cell[], colIndex: number) => string | null | undefined
  /** Returns staged visual state (`edited` or `deleted`) for a cell, or `undefined` when clean. */
  stateOf: (row: Cell[], colIndex: number) => { kind: 'edited' | 'deleted', original?: string | null } | undefined
}

const EMPTY_META: CellMeta = { kind: 'empty' }
const DELETED_META: CellMeta = { kind: 'deleted', title: 'Staged for deletion' }
const UNITS = ['', 'KB', 'MB', 'GB'] as const
const US_NUMBER = new Intl.NumberFormat('en-US')

/** The text of a cell. A shortened one ends in an ellipsis, so it is never taken for the whole. */
export function cellText(cell: Cell | undefined): string | null {
  if (typeof cell === 'string')
    return cell
  if (cell === null || cell === undefined)
    return null
  return 'text' in cell ? `${cell.text}…` : `0x${cell.hex}${cell.hex.length / 2 < cell.bytes ? '…' : ''}`
}

export function sizeOf(bytes: number): string {
  if (bytes < 1024)
    return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`
  const step = Math.min(3, Math.floor(Math.log2(bytes) / 10))
  const scaled = bytes / 1024 ** step
  return `${scaled.toFixed(scaled < 10 ? 1 : 0)} ${UNITS[step]}`
}

/** Escapes a list of cell values as an RFC 4180 CSV line. */
export function formatCsvRow(values: readonly (string | null)[]): string {
  return values.map((val) => {
    if (val === null)
      return ''
    return /[",\r\n]/.test(val) ? `"${val.replaceAll('"', '""')}"` : val
  }).join(',')
}

/** Formats columns and rows as a GitHub-flavored Markdown table. */
export function formatMarkdownTable(columns: readonly ResultColumn[], rows: readonly Cell[][], maxRows = 500): string {
  if (!columns.length)
    return ''
  const escapeCell = (text: string): string => text.replaceAll('|', '\\|').replace(/\r?\n/g, ' ')
  const header = `| ${columns.map(col => escapeCell(col.name)).join(' | ')} |`
  const divider = `| ${columns.map(col => col.kind === 'number' ? '---:' : '---').join(' | ')} |`
  const body = rows.slice(0, maxRows).map(row => `| ${columns.map((_, i) => {
    const text = cellText(row[i])
    return text === null ? '*NULL*' : escapeCell(text)
  }).join(' | ')} |`)
  return [header, divider, ...body].join('\n')
}

/** Result columns for the grid. A row is a list, so a column is known by its place: two may have the same name. */
export function gridColumns(columns: ResultColumn[], overlay?: StagedOverlay | null): GridColumn[] {
  return columns.map(({ name, kind }, index) => ({
    key: String(index),
    label: name,
    type: kind === 'number' ? 'number' : kind === 'boolean' ? 'boolean' : kind === 'date' ? 'date' : kind === 'json' ? 'json' : 'string',
    accessor: overlay
      ? (row) => {
          const staged = overlay.valueOf(row, index)
          return staged !== undefined ? staged : cellText(row[index])
        }
      : row => cellText(row[index]),
  }))
}

/** What a cell is besides its text. `links` maps a column's place to what following it opens. */
export function cellMeta(links: ReadonlyMap<string, string>, overlay?: StagedOverlay | null): (row: Cell[], column: { key: string }) => CellMeta | undefined {
  const hasLinks = links.size > 0
  const linkMetas: (CellMeta | undefined)[] = []
  if (hasLinks) {
    for (const [key, title] of links)
      linkMetas[+key] = { kind: 'link', title }
  }
  return (row, { key }) => {
    const index = +key
    if (overlay) {
      const staged = overlay.stateOf(row, index)
      if (staged) {
        if (staged.kind === 'deleted')
          return DELETED_META
        const orig = staged.original === null ? 'NULL' : staged.original === '' ? 'empty' : staged.original
        return { kind: 'edited', title: orig !== undefined ? `Original: ${orig}` : 'Staged edit' }
      }
    }
    const cell = row[index]
    if (cell === '')
      return EMPTY_META
    if (cell === null || cell === undefined)
      return undefined
    if (typeof cell === 'object')
      return 'text' in cell ? { title: `Shortened. ${US_NUMBER.format(cell.length)} characters in all.` } : { kind: 'binary', title: sizeOf(cell.bytes) }
    return hasLinks ? linkMetas[index] : undefined
  }
}
