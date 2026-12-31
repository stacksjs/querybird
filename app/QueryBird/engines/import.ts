import type { StagedValue } from '../sql/changes'
import { Buffer } from 'node:buffer'
import { existsSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { EngineFailure } from './errors'

export interface ImportPreview {
  format: 'csv' | 'json'
  columns: string[]
  sample: Record<string, StagedValue>[]
  totalRows: number
}

/** Parses RFC-4180 CSV text into rows of strings, keeping empty strings distinct from missing fields. */
export function parseCsv(text: string, maxRows = Number.POSITIVE_INFINITY): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  const clean = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
  const len = clean.length
  let i = 0

  while (i < len && rows.length < maxRows) {
    let field = ''
    if (clean[i] === '"') {
      i++
      let start = i
      while (i < len) {
        if (clean[i] === '"') {
          field += clean.slice(start, i)
          if (clean[i + 1] === '"') {
            field += '"'
            i += 2
            start = i
          }
          else {
            i++
            break
          }
        }
        else {
          i++
        }
      }
      if (start < i && clean[i - 1] !== '"')
        field += clean.slice(start, i)
      // Consume any trailing characters up to delimiter/newline
      const tailStart = i
      while (i < len && clean[i] !== ',' && clean[i] !== '\r' && clean[i] !== '\n')
        i++
      if (i > tailStart)
        field += clean.slice(tailStart, i)
    }
    else {
      const start = i
      while (i < len && clean[i] !== ',' && clean[i] !== '\r' && clean[i] !== '\n')
        i++
      field = clean.slice(start, i)
    }

    row.push(field)
    if (i >= len) {
      if (row.length > 1 || row[0] !== '')
        rows.push(row)
      row = []
      break
    }
    const sep = clean[i]!
    if (sep === ',') {
      i++
      if (i === len) {
        row.push('')
        rows.push(row)
        row = []
      }
      continue
    }
    if (sep === '\r' && clean[i + 1] === '\n')
      i += 2
    else
      i++
    if (row.length > 1 || row[0] !== '')
      rows.push(row)
    row = []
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
      // Fall back to NDJSON / JSON Lines (`{...}\n{...}`) when the file is not a single JSON array.
      const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0)
      if (lines.length > 0) {
        try {
          parsed = lines.map(line => JSON.parse(line))
        }
        catch {
          throw new EngineFailure({ message: `The JSON file could not be read: ${(error as Error).message}`, code: 'BAD_IMPORT' })
        }
      }
      else {
        throw new EngineFailure({ message: `The JSON file could not be read: ${(error as Error).message}`, code: 'BAD_IMPORT' })
      }
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      parsed = [parsed]
    if (!Array.isArray(parsed))
      throw new EngineFailure({ message: 'JSON import expects an array of row objects or NDJSON lines.', code: 'BAD_IMPORT' })
    const colSet = new Set<string>()
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i]
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        for (const key of Object.keys(item))
          colSet.add(key)
      }
    }
    const columns = [...colSet]
    const rows: Record<string, StagedValue>[] = []
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i] as Record<string, unknown> | null
      if (!item || typeof item !== 'object' || Array.isArray(item))
        continue
      const record: Record<string, StagedValue> = {}
      for (let c = 0; c < columns.length; c++) {
        const col = columns[c]!
        const val = item[col]
        record[col] = val === null || val === undefined ? null : typeof val === 'object' ? JSON.stringify(val) : String(val)
      }
      rows.push(record)
    }
    return { columns, rows }
  }

  const grid = parseCsv(text)
  if (!grid.length)
    return { columns: [], rows: [] }
  const headers = grid[0]!.map((name, index) => name.trim() || `column_${index + 1}`)
  const emptyAsNull = options.emptyAsNull !== false
  const rowCount = grid.length - 1
  const rows: Record<string, StagedValue>[] = new Array(rowCount)
  for (let r = 0; r < rowCount; r++) {
    const values = grid[r + 1]!
    const record: Record<string, StagedValue> = {}
    for (let index = 0; index < headers.length; index++) {
      const raw = values[index]
      record[headers[index]!] = raw === undefined || (emptyAsNull && raw === '') ? null : raw
    }
    rows[r] = record
  }
  return { columns: headers, rows }
}

export async function previewImportFile(path: string, format: 'csv' | 'json', options: { emptyAsNull?: boolean } = {}): Promise<ImportPreview> {
  if (!path || !existsSync(path) || statSync(path).isDirectory())
    throw new EngineFailure({ message: `There is no file at ${path || 'an empty path'}.`, code: 'FILE_NOT_FOUND' })
  // Fast head-only preview for large CSVs (> 256 KB): read first 128 KB for sample + count newlines without parsing the whole file.
  const fileSize = statSync(path).size
  if (format === 'csv' && fileSize > 262_144) {
    const handle = await open(path, 'r')
    try {
      const headBuf = Buffer.allocUnsafe(Math.min(131_072, fileSize))
      const { bytesRead } = await handle.read(headBuf, 0, headBuf.length, 0)
      const headText = headBuf.subarray(0, bytesRead).toString('utf8')
      const grid = parseCsv(headText, 22)
      const headers = (grid[0] ?? []).map((name, index) => name.trim() || `column_${index + 1}`)
      const emptyAsNull = options.emptyAsNull !== false
      const sample = grid.slice(1, 21).map((values) => {
        const record: Record<string, StagedValue> = {}
        for (let index = 0; index < headers.length; index++) {
          const raw = values[index]
          record[headers[index]!] = raw === undefined || (emptyAsNull && raw === '') ? null : raw
        }
        return record
      })
      let newlines = 0
      let lastByte = 0x0A
      const scanBuf = Buffer.allocUnsafe(65_536)
      let pos = 0
      while (pos < fileSize) {
        const chunk = await handle.read(scanBuf, 0, scanBuf.length, pos)
        if (chunk.bytesRead <= 0)
          break
        const view = chunk.bytesRead === scanBuf.length ? scanBuf : scanBuf.subarray(0, chunk.bytesRead)
        lastByte = view[view.length - 1]!
        let idx = -1
        while ((idx = view.indexOf(0x0A, idx + 1)) !== -1)
          newlines++
        pos += chunk.bytesRead
      }
      const totalLines = fileSize > 0 && lastByte !== 0x0A ? newlines + 1 : newlines
      return { format, columns: headers, sample, totalRows: Math.max(sample.length, totalLines - 1) }
    }
    finally {
      await handle.close()
    }
  }
  const { columns, rows } = await readImportFile(path, format, options)
  return { format, columns, sample: rows.slice(0, 20), totalRows: rows.length }
}
