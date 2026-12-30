import type { Cell, Value } from './types'
import { Buffer } from 'node:buffer'

/** Longer than this is shortened: a grid cell shows one line, and a thousand long ones would slow the window down. */
export const LONG_TEXT = 2000
const HEX_PREVIEW = 32
/** How much of the shortened values an engine process keeps, to show in full when someone opens one. */
const KEPT_BYTES = 64 * 1024 * 1024

const kept = new Map<string, string | Uint8Array>()
let keptBytes = 0
let refSeq = 0

function byteSizeOf(value: string | Uint8Array): number {
  return typeof value === 'string' ? value.length * 2 : value.byteLength
}

function keep(value: string | Uint8Array): string {
  const ref = (++refSeq).toString(36)
  kept.set(ref, value)
  keptBytes += byteSizeOf(value)
  for (const [oldest, old] of kept) {
    // The newest always stays, however large it is.
    if (keptBytes <= KEPT_BYTES || oldest === ref)
      break
    kept.delete(oldest)
    keptBytes -= byteSizeOf(old)
  }
  return ref
}

/** The whole value behind a `ref`, or undefined when newer results have pushed it out. */
export function keptValue(ref: string): string | Uint8Array | undefined {
  return kept.get(ref)
}

/** A value as the window draws it. */
export function cellOf(value: Value): Cell {
  if (value === null)
    return null
  if (typeof value !== 'string')
    return { bytes: value.byteLength, hex: Buffer.from(value.buffer, value.byteOffset, Math.min(HEX_PREVIEW, value.byteLength)).toString('hex'), ref: keep(value) }
  if (value.length <= LONG_TEXT)
    return value
  // Never end in half of a character that takes two units.
  const code = value.charCodeAt(LONG_TEXT - 1)
  const end = (code >= 0xD800 && code <= 0xDBFF) ? LONG_TEXT - 1 : LONG_TEXT
  return { text: value.slice(0, end), length: value.length, ref: keep(value) }
}
