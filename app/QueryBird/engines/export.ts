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
  let jsonKeys: string[] | undefined
  let sqlPrefix = ''
  let maskedFlags: boolean[] | undefined
  let lines: string[] = []
  let bufferedChars = 0
  const FLUSH_THRESHOLD = 262_144
  const flush = async (): Promise<void> => {
    if (!lines.length)
      return
    const joined = lines.join('')
    lines = []
    bufferedChars = 0
    const encoded = Buffer.from(joined, 'utf8')
    await handle.write(encoded)
    bytes += encoded.byteLength
  }
  const write = (text: string): void => {
    if (!text)
      return
    lines.push(text)
    bufferedChars += text.length
  }
  try {
    for await (const part of parts) {
      if (!columns) {
        columns = part.columns
        if (format === 'json')
          jsonKeys = uniqueNames(columns).map(name => `${JSON.stringify(name)}: `)
        else if (format === 'sql')
          sqlPrefix = `INSERT INTO ${quoteTable(table ?? { schema: null, name: 'table_name' }, dialect)} (${columns.map(({ name }) => quoteName(name, dialect)).join(', ')}) VALUES (`
        maskedFlags = maskedSet.size ? columns.map(c => maskedSet.has(c.name.toLowerCase())) : undefined
        write(opening(columns, format))
      }
      for (const row of part.rows) {
        write(formatRow(row, columns, jsonKeys, sqlPrefix, maskedFlags, rows++, dialect, format))
        if (bufferedChars >= FLUSH_THRESHOLD)
          await flush()
      }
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

function formatRow(
  row: Value[],
  columns: ResultColumn[],
  jsonKeys: string[] | undefined,
  sqlPrefix: string,
  maskedFlags: boolean[] | undefined,
  index: number,
  dialect: SupportedDialect,
  format: ExportFormat,
): string {
  const len = row.length
  if (format === 'csv') {
    let out = ''
    for (let at = 0; at < len; at++) {
      if (at)
        out += ','
      const raw = row[at]!
      if (raw === null)
        continue
      const value = maskedFlags?.[at] ? MASK_PLACEHOLDER : raw
      out += csvField(typeof value === 'string' ? value : hex(value))
    }
    return `${out}\r\n`
  }
  if (format === 'json') {
    let out = index ? ',\n  {' : '\n  {'
    for (let at = 0; at < len; at++) {
      if (at)
        out += ', '
      const raw = row[at]!
      const value = (raw !== null && maskedFlags?.[at]) ? MASK_PLACEHOLDER : raw
      out += jsonKeys![at]! + jsonValue(value, columns[at]!)
    }
    return `${out}}`
  }
  let out = sqlPrefix
  for (let at = 0; at < len; at++) {
    if (at)
      out += ', '
    const raw = row[at]!
    const value = (raw !== null && maskedFlags?.[at]) ? MASK_PLACEHOLDER : raw
    out += sqlValue(value, columns[at]!, dialect)
  }
  return `${out});\n`
}

const hex = (value: Uint8Array): string => Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex')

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
