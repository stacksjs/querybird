import { defineStore, registerStoresClient, state } from '@stacksjs/stx'

export type SidebarKind = 'table' | 'view'
export interface SidebarItem { name: string, kind: SidebarKind, rows: number }
export interface ShellTab { id: string, title: string, kind: SidebarKind | 'query', preview?: boolean, unsaved?: boolean }

/** What the parts of the window share: the sidebar, the open tabs and the row count. */
export const shellStore = defineStore('qb-shell', () => {
  const sidebarOpen = state(true)
  const inspectorOpen = state(true)
  const tabs = state<ShellTab[]>([
    { id: 'orders', title: 'orders', kind: 'table' },
    { id: 'query-1', title: 'Query 1', kind: 'query', unsaved: true },
  ])
  const activeTab = state('orders')
  const rowCount = state(0)

  /** A single click reuses the one preview tab; `keep` pins it. */
  function open(name: string, kind: SidebarKind, keep = false): void {
    const list = tabs()
    const existing = list.find(tab => tab.id === name)
    if (!existing)
      tabs.set([...list.filter(tab => !tab.preview), { id: name, title: name, kind, preview: !keep }])
    else if (keep && existing.preview)
      tabs.set(list.map(tab => tab.id === name ? { ...tab, preview: false } : tab))
    activeTab.set(name)
  }

  function newQuery(): void {
    const number = tabs().filter(tab => tab.kind === 'query').reduce((highest, tab) => Math.max(highest, Number(tab.id.split('-')[1])), 0) + 1
    tabs.set([...tabs(), { id: `query-${number}`, title: `Query ${number}`, kind: 'query' }])
    activeTab.set(`query-${number}`)
  }

  function close(id: string): void {
    const list = tabs()
    const index = list.findIndex(tab => tab.id === id)
    const rest = list.filter(tab => tab.id !== id)
    tabs.set(rest)
    if (activeTab() === id)
      activeTab.set((rest[index] ?? rest[index - 1])?.id ?? '')
  }

  return { sidebarOpen, inspectorOpen, tabs, activeTab, rowCount, open, newQuery, close }
})

// Found by name in a packaged build too, where each component is its own script.
if (typeof window !== 'undefined')
  registerStoresClient({ shellStore })
