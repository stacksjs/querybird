import type { TableRef } from '../sql/select'
import type { ExportFormat } from './protocol'
import type { ResultColumn, ResultSet, SupportedDialect, Value } from './types'
import { Buffer } from 'node:buffer'
import { open, rename, rm } from 'node:fs/promises'
import { quoteName, quoteTable, quoteValue } from '../sql/select'

export interface ExportOptions { format: ExportFormat, path: string, table?: TableRef, maskedColumns?: string[] }

const MASK_PLACEHOLDER = '••••••••'

/**
 * Writes a result to a file as it arrives. It goes to a file beside the chosen
 * one first, so stopping halfway or a full disk never leaves half an export
 * under the real name, or destroys the file it was to replace.
 */
export async function exportTo(parts: AsyncIterable<ResultSet> | Iterable<ResultSet>, dialect: SupportedDialect, { format, path, table, maskedColumns }: ExportOptions): Promise<{ rows: number, bytes: number }> {
  const unfinished = `${path}.${process.pid}.part`
  const handle = await open(unfinished, 'w')
  const maskedSet = new Set((maskedColumns ?? []).map(c => c.toLowerCase()))
  let rows = 0
  let bytes = 0
  let columns: ResultColumn[] | undefined
  let names: string[] | undefined
  let maskedIndexes: Set<number> | undefined
  let chunk = ''
  const flush = async (): Promise<void> => {
    if (!chunk)
      return
    const encoded = Buffer.from(chunk, 'utf8')
    chunk = ''
    await handle.write(encoded)
    bytes += encoded.byteLength
  }
  const write = (text: string): void => {
    chunk += text
  }
  try {
    for await (const part of parts) {
      if (!columns) {
        columns = part.columns
        names = format === 'json' ? uniqueNames(columns) : undefined
        maskedIndexes = new Set(columns.map((c, idx) => maskedSet.has(c.name.toLowerCase()) ? idx : -1).filter(i => i >= 0))
        write(opening(columns, format))
      }
      for (const row of part.rows) {
        const safeRow = maskedIndexes?.size
          ? row.map((v, idx) => (maskedIndexes!.has(idx) && v !== null) ? MASK_PLACEHOLDER : v)
          : row
        write(line(safeRow, columns, names, rows++, dialect, format, table))
        if (chunk.length >= 65_536)
          await flush()
      }
      await flush()
    }
    if (!columns && format === 'json')
      write('[]\n')
    else
      write(format === 'json' ? (rows ? '\n]\n' : ']\n') : '')
    await flush()
    await handle.close()
    await rename(unfinished, path)
    return { rows, bytes }
  }
  catch (error) {
    await handle.close().catch(() => {})
    await rm(unfinished, { force: true })
    throw error
  }
}

function opening(columns: ResultColumn[], format: ExportFormat): string {
  if (format === 'csv')
    return `${columns.map(({ name }) => csvField(name)).join(',')}\r\n`
  return format === 'json' ? '[' : ''
}

function line(row: Value[], columns: ResultColumn[], names: string[] | undefined, index: number, dialect: SupportedDialect, format: ExportFormat, table: TableRef | undefined): string {
  if (format === 'csv')
    return `${row.map(value => value === null ? '' : csvField(typeof value === 'string' ? value : hex(value))).join(',')}\r\n`
  if (format === 'json')
    return `${index ? ',' : ''}\n  {${row.map((value, at) => `${JSON.stringify(names![at])}: ${jsonValue(value, columns[at]!)}`).join(', ')}}`
  const target = quoteTable(table ?? { schema: null, name: 'table_name' }, dialect)
  return `INSERT INTO ${target} (${columns.map(({ name }) => quoteName(name, dialect)).join(', ')}) VALUES (${row.map((value, at) => sqlValue(value, columns[at]!, dialect)).join(', ')});\n`
}

const hex = (value: Uint8Array): string => Buffer.from(value).toString('hex')

/** NULL is left out and empty text is quoted, so the two can be told apart again. */
export function csvField(value: string): string {
  return value === '' || /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i

function jsonValue(value: Value, { kind }: ResultColumn): string {
  if (value === null)
    return 'null'
  if (typeof value !== 'string')
    return JSON.stringify(hex(value))
  // Written digit for digit: a reader that rounds large numbers does so knowingly.
  if (kind === 'number' && JSON_NUMBER.test(value))
    return value
  if (kind === 'boolean' && /^(?:true|false|0|1)$/.test(value))
    return String(value === 'true' || value === '1')
  if (kind === 'json') {
    try {
      JSON.parse(value)
      return value
    }
    catch { /* stored in a JSON column, but not JSON */ }
  }
  return JSON.stringify(value)
}

function sqlValue(value: Value, { kind }: ResultColumn, dialect: SupportedDialect): string {
  if (value === null)
    return 'NULL'
  if (typeof value !== 'string')
    return dialect === 'postgres' ? `'\\x${hex(value)}'` : `X'${hex(value)}'`
  if (kind === 'boolean' && /^(?:true|false|0|1)$/i.test(value))
    return dialect === 'postgres' ? (value.toLowerCase() === 'true' || value === '1' ? 'TRUE' : 'FALSE') : (value.toLowerCase() === 'true' || value === '1' ? '1' : '0')
  return kind === 'number' && JSON_NUMBER.test(value) ? value : quoteValue(value, dialect)
}

/** Two columns called `id` become `id` and `id_2`: an object cannot hold both. */
function uniqueNames(columns: ResultColumn[]): string[] {
  const used = new Set<string>()
  return columns.map(({ name }) => {
    let unique = name
    for (let number = 2; used.has(unique); number++)
      unique = `${name}_${number}`
    used.add(unique)
    return unique
  })
}
