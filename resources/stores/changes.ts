import type { ColumnMeta, StagedOperation, StagedValue } from '../../app/QueryBird/sql/changes'
import type { TableRef } from '../../app/QueryBird/sql/select'
import { batch, defineStore, derived, registerStoresClient, state } from '@stacksjs/stx'
import { agent } from '../functions/agent-client'

export interface StagedEntry {
  id: string
  op: StagedOperation
}

export interface ReviewResponse {
  statements: string[]
  sql: string
  partialWarning?: string
  environment: string
  accessMode: string
  requiresNameConfirm: boolean
  connectionName: string
}

/** Staged row edits waiting for review, plus the most recent applied change set for undo. */
export const changesStore = defineStore('qb-changes', () => {
  const connectionId = state('')
  const entries = state<StagedEntry[]>([])
  const failedIndex = state<number | null>(null)
  const lastApplied = state<{ connectionId: string, changeSetId: string, count: number } | null>(null)

  const entriesById = derived(() => new Map(entries().map(entry => [entry.id, entry])))
  const entryById = (id: string): StagedEntry | undefined => entriesById().get(id)

  const tableKey = (table: TableRef): string => `${table.schema ?? ''}\n${table.name}`

  function resetForConnection(uuid: string): void {
    if (connectionId() === uuid)
      return
    batch(() => {
      connectionId.set(uuid)
      entries.set([])
      failedIndex.set(null)
      lastApplied.set(null)
    })
  }

  function rowIdentity(table: TableRef, keyColumns: string[], row: Record<string, StagedValue>): string {
    return `${tableKey(table)}:${keyColumns.map(col => `${col}=${row[col] ?? 'NULL'}`).join('&')}`
  }

  /** Stages a cell edit on an existing keyed row, coalescing multiple edits to the same row. */
  function stageUpdate(table: TableRef, keyColumns: string[], columns: ColumnMeta[], before: Record<string, StagedValue>, column: string, nextValue: StagedValue): void {
    const id = `update:${rowIdentity(table, keyColumns, before)}`
    failedIndex.set(null)
    const list = entries()
    const existing = entriesById().get(id)
    if (existing && existing.op.kind === 'update') {
      const after = { ...existing.op.after, [column]: nextValue }
      // Remove columns reverted back to their original value.
      if (existing.op.before && existing.op.before[column] === nextValue)
        delete after[column]
      if (!Object.keys(after).length) {
        entries.set(list.filter(entry => entry.id !== id))
      }
      else {
        entries.set(list.map(entry => entry.id === id ? { ...entry, op: { ...entry.op, after } } : entry))
      }
      return
    }
    if (before[column] === nextValue)
      return
    entries.set([...list, { id, op: { kind: 'update', table, keyColumns, columns, before: { ...before }, after: { [column]: nextValue } } }])
  }

  function stageInsert(table: TableRef, keyColumns: string[], columns: ColumnMeta[], after: Record<string, StagedValue>): void {
    failedIndex.set(null)
    entries.set([...entries(), { id: `insert:${crypto.randomUUID()}`, op: { kind: 'insert', table, keyColumns, columns, after: { ...after } } }])
  }

  function stageDelete(table: TableRef, keyColumns: string[], columns: ColumnMeta[], before: Record<string, StagedValue>): void {
    const rowId = rowIdentity(table, keyColumns, before)
    const delId = `delete:${rowId}`
    const updId = `update:${rowId}`
    failedIndex.set(null)
    // Single pass: drop any pending update on the same row and toggle delete cleanly.
    let hadDelete = false
    const rest: StagedEntry[] = []
    for (const entry of entries()) {
      if (entry.id === delId)
        hadDelete = true
      else if (entry.id !== updId)
        rest.push(entry)
    }
    if (hadDelete) {
      entries.set(rest)
      return
    }
    rest.push({ id: delId, op: { kind: 'delete', table, keyColumns, columns, before: { ...before } } })
    entries.set(rest)
  }

  function remove(id: string): void {
    failedIndex.set(null)
    entries.set(entries().filter(entry => entry.id !== id))
  }

  function discard(): void {
    failedIndex.set(null)
    entries.set([])
  }

  async function review(uuid: string): Promise<ReviewResponse> {
    return agent.post<ReviewResponse>(`/connections/${uuid}/changes/review`, { operations: entries().map(entry => entry.op) })
  }

  async function apply(uuid: string, confirmName?: string): Promise<{ applied: number, changeSetId: string | null, ms: number }> {
    failedIndex.set(null)
    try {
      const res = await agent.post<{ applied: number, changeSetId: string | null, ms: number }>(`/connections/${uuid}/changes/apply`, {
        operations: entries().map(entry => entry.op),
        ...(confirmName ? { confirmName } : {}),
      })
      entries.set([])
      if (res.changeSetId)
        lastApplied.set({ connectionId: uuid, changeSetId: res.changeSetId, count: res.applied })
      return res
    }
    catch (error) {
      const index = (error as { detail?: { operationIndex?: number } }).detail?.operationIndex
      if (typeof index === 'number')
        failedIndex.set(index)
      throw error
    }
  }

  async function undo(): Promise<{ undone: number, ms: number } | null> {
    const recent = lastApplied()
    if (!recent)
      return null
    const res = await agent.post<{ undone: number, ms: number }>(`/connections/${recent.connectionId}/changes/${recent.changeSetId}/undo`, {})
    lastApplied.set(null)
    return res
  }

  return { connectionId, entries, entryById, failedIndex, lastApplied, resetForConnection, stageUpdate, stageInsert, stageDelete, remove, discard, review, apply, undo }
})

if (typeof window !== 'undefined')
  registerStoresClient({ changesStore })
