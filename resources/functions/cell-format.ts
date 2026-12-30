import type { Cell, ResultColumn } from '../../app/QueryBird/engines/types'

export interface GridColumn { key: string, label: string, type: 'string' | 'number' | 'boolean', accessor: (row: Cell[]) => string | null }
export interface CellMeta { kind?: 'link' | 'binary' | 'empty', title?: string }

/** The text of a cell. A shortened one ends in an ellipsis, so it is never taken for the whole. */
export function cellText(cell: Cell | undefined): string | null {
  if (cell === null || cell === undefined || typeof cell === 'string')
    return cell ?? null
  return 'text' in cell ? `${cell.text}…` : `0x${cell.hex}${cell.hex.length / 2 < cell.bytes ? '…' : ''}`
}

export function sizeOf(bytes: number): string {
  if (bytes < 1024)
    return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`
  const step = Math.min(3, Math.floor(Math.log2(bytes) / 10))
  return `${(bytes / 1024 ** step).toFixed(bytes / 1024 ** step < 10 ? 1 : 0)} ${['', 'KB', 'MB', 'GB'][step]}`
}

/** Result columns for the grid. A row is a list, so a column is known by its place: two may have the same name. */
export function gridColumns(columns: ResultColumn[]): GridColumn[] {
  return columns.map(({ name, kind }, index) => ({
    key: String(index),
    label: name,
    type: kind === 'number' ? 'number' : kind === 'boolean' ? 'boolean' : 'string',
    accessor: row => cellText(row[index]),
  }))
}

/** What a cell is besides its text. `links` maps a column's place to what following it opens. */
export function cellMeta(links: ReadonlyMap<string, string>): (row: Cell[], column: { key: string }) => CellMeta | undefined {
  return (row, { key }) => {
    const cell = row[Number(key)]
    if (cell === '')
      return { kind: 'empty' }
    if (cell && typeof cell === 'object')
      return 'text' in cell ? { title: `Shortened. ${cell.length.toLocaleString('en-US')} characters in all.` } : { kind: 'binary', title: sizeOf(cell.bytes) }
    const target = links.get(key)
    return target && cell !== null ? { kind: 'link', title: target } : undefined
  }
}
