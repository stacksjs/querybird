import type { EngineError } from './types'

const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder('utf-8')

/** A mistake the database reported, ready to show: never a stack trace. */
export class EngineFailure extends Error {
  constructor(public readonly detail: EngineError) {
    super(detail.message)
  }
}

/** A byte position as a character position. They differ after the first accent or emoji. */
export function offsetOfByte(sql: string, byte: number): number {
  return utf8Decoder.decode(utf8Encoder.encode(sql).subarray(0, byte)).length
}

/** A position counted in whole characters, as PostgreSQL does, as an index into a JavaScript string. */
export function offsetOfCharacter(sql: string, character: number): number {
  let offset = 0
  for (const symbol of sql) {
    if (character-- <= 0)
      break
    offset += symbol.length
  }
  return offset
}

export function detailOf(error: unknown): EngineError {
  if (error instanceof EngineFailure)
    return error.detail
  return { message: error instanceof Error ? error.message : String(error) }
}
