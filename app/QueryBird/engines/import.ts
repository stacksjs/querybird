import type { StagedValue } from '../sql/changes'
import { existsSync, statSync } from 'node:fs'
import { EngineFailure } from './errors'

export interface ImportPreview {
  format: 'csv' | 'json'
  columns: string[]
  sample: Record<string, StagedValue>[]
  totalRows: number
}

/** Parses RFC-4180 CSV text into rows of strings, keeping empty strings distinct from missing fields. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const clean = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"'
          i++
        }
        else {
          quoted = false
        }
      }
      else {
        field += ch
      }
      continue
    }
    if (ch === '"' && field === '') {
      quoted = true
    }
    else if (ch === ',') {
      row.push(field)
      field = ''
    }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n')
        i++
      row.push(field)
      field = ''
      if (row.length > 1 || row[0] !== '')
        rows.push(row)
      row = []
    }
    else {
      field += ch
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    if (row.length > 1 || row[0] !== '')
      rows.push(row)
  }
  return rows
}

/** Reads a CSV or JSON file into normalized column headers and string/null row records. */
export async function readImportFile(path: string, format: 'csv' | 'json', options: { emptyAsNull?: boolean } = {}): Promise<{ columns: string[], rows: Record<string, StagedValue>[] }> {
  if (!path || !existsSync(path) || statSync(path).isDirectory())
    throw new EngineFailure({ message: `There is no file at ${path || 'an empty path'}.`, code: 'FILE_NOT_FOUND' })
  const text = await Bun.file(path).text()

  if (format === 'json') {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    }
    catch (error) {
      throw new EngineFailure({ message: `The JSON file could not be read: ${(error as Error).message}`, code: 'BAD_IMPORT' })
    }
    if (!Array.isArray(parsed))
      throw new EngineFailure({ message: 'JSON import expects an array of row objects.', code: 'BAD_IMPORT' })
    const colSet = new Set<string>()
    for (const item of parsed) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        for (const key of Object.keys(item))
          colSet.add(key)
      }
    }
    const columns = [...colSet]
    const rows = parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
      .map((item) => {
        const record: Record<string, StagedValue> = {}
        for (const col of columns) {
          const val = item[col]
          record[col] = val === null || val === undefined ? null : typeof val === 'object' ? JSON.stringify(val) : String(val)
        }
        return record
      })
    return { columns, rows }
  }

  const grid = parseCsv(text)
  if (!grid.length)
    return { columns: [], rows: [] }
  const headers = grid[0]!.map((name, index) => name.trim() || `column_${index + 1}`)
  const emptyAsNull = options.emptyAsNull !== false
  const rows = grid.slice(1).map((values) => {
    const record: Record<string, StagedValue> = {}
    for (let index = 0; index < headers.length; index++) {
      const raw = values[index]
      record[headers[index]!] = raw === undefined || (emptyAsNull && raw === '') ? null : raw
    }
    return record
  })
  return { columns: headers, rows }
}

export async function previewImportFile(path: string, format: 'csv' | 'json', options: { emptyAsNull?: boolean } = {}): Promise<ImportPreview> {
  const { columns, rows } = await readImportFile(path, format, options)
  return { format, columns, sample: rows.slice(0, 20), totalRows: rows.length }
}
