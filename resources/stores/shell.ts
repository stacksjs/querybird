import type { Cell, ResultColumn } from '../../app/QueryBird/engines/types'
import type { NativeMenuEntry } from '../functions/desktop-bridge'
import { componentApi } from '@stacksjs/components/component-api'
import { batch, defineStore, registerStoresClient, state } from '@stacksjs/stx'
import { showNativeContextMenu } from '../functions/desktop-bridge'

/** What the status line says about whatever is in front. */
export interface StatusFacts { rows?: string, ms?: number, note?: string, problem?: boolean }
/** The row the side panel shows, and where the rest of a shortened value is fetched. */
export interface InspectedRow {
  title: string
  columns: ResultColumn[]
  row: Cell[]
  lane: string
  links: Map<string, string>
  follow?: (column: string) => void
  /** Toggle Rule 10 reveal/hide on a masked column. */
  revealedColumns?: string[]
  toggleReveal?: (column: string) => void
  /** Editable table metadata when the row comes from a keyed table on a writable connection. */
  editable?: {
    table: { schema: string | null, name: string }
    keyColumns: string[]
    readonlyReason?: string
  }
}
export type DialogName = 'connection' | 'settings' | 'save-query' | 'review' | 'import' | 'create-table' | 'restore' | 'shortcuts' | 'global-search' | 'transfers' | ''
/** A line of a menu. One without `run` only shows something, or opens its `children`. */
export type MenuEntry = NativeMenuEntry

/** What the parts of the window share that is not about the data. */
export const shellStore = defineStore('qb-shell', () => {
  const sidebarOpen = state(true)
  const sidebarWidth = state(240)
  const inspectorOpen = state(true)
  const inspectorWidth = state(300)
  const assistantOpen = state(false)
  /** Which connections the first screen lists. */
  const environment = state('all')
  const dialog = state<DialogName>('')
  /** What the open dialog is about. */
  const subject = state<Record<string, unknown>>({})
  const status = state<StatusFacts>({})
  const rangeStats = state('')
  const inspected = state<InspectedRow | null>(null)
  const notice = state('')
  const agentOffline = state(false)
  /** What the tab in front can do, put here by the tab. */
  const actions: Record<string, (() => void) | undefined> = {}
  /** The button the export menu opens under. */
  const exportFrom: { current: Element | null } = { current: null }
  const picks = new Map<string, () => void>()
  let clearing: ReturnType<typeof setTimeout> | undefined

  function show(name: DialogName, about: Record<string, unknown> = {}): void {
    batch(() => {
      subject.set(about)
      dialog.set(name)
    })
  }

  /** Says something in the status line for a few seconds. */
  function say(text: string): void {
    clearTimeout(clearing)
    notice.set(text)
    clearing = setTimeout(() => notice.set(''), 6000)
  }

  const act = (name: string): void => actions[name]?.()

  /** Opens the window's native OS menu in Craft, or falls back to the stx menu in a browser. */
  function menu(at: { x: number, y: number } | Element, entries: MenuEntry[]): void {
    if (showNativeContextMenu(at, entries))
      return
    picks.clear()
    const drawn = (list: MenuEntry[]): object[] => list.map((entry) => {
      if ('separator' in entry)
        return entry
      const { run, children, ...facts } = entry
      const id = String(picks.size)
      picks.set(id, run ?? (() => {}))
      return { ...facts, id, ...(children ? { children: drawn(children) } : {}) }
    })
    componentApi<{ open: (at: unknown, items: object[]) => void }>('qb-menu')?.open(at, drawn(entries))
  }
  const pick = (id: string): void => picks.get(id)?.()

  return { sidebarOpen, sidebarWidth, inspectorOpen, inspectorWidth, assistantOpen, environment, dialog, subject, status, rangeStats, inspected, notice, agentOffline, actions, exportFrom, show, say, act, menu, pick }
})

// Found by name in a packaged build too, where each component is its own script.
if (typeof window !== 'undefined')
  registerStoresClient({ shellStore })
