import type { ConnectionInfo } from '../../resources/stores/connections'
import { MemorySettingsStore, Settings } from '@stacksjs/settings'
import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closePreferencesStore, initPreferencesStore, readPreferences, savePreferences } from '../../app/QueryBird/preferences'
import { packFilters, unpackFilters } from '../../app/QueryBird/workspaces'
import { agent, onAgentStatus } from '../../resources/functions/agent-client'
import { shellCommands } from '../../resources/functions/commands'
import { changesStore } from '../../resources/stores/changes'
import { shellStore } from '../../resources/stores/shell'
import { workspaceStore } from '../../resources/stores/workspace'

const commands = shellCommands()
const table = (name: string): { schema: string, name: string } => ({ schema: 'main', name })
const titles = (): string[] => workspaceStore.tabs().map(tab => tab.title)

beforeEach(() => {
  workspaceStore.connection.set(null)
  workspaceStore.tabs.set([])
  workspaceStore.active.set('')
})

test('no two commands share an id', () => {
  const ids = commands.map(command => command.id)
  expect(new Set(ids).size).toBe(ids.length)
})

test('Cmd+R refreshes the data. Unclaimed, it would reload the page', () => {
  expect(commands.find(command => command.shortcut === 'cmd+r')?.id).toBe('refresh')
})

test('an open dialog keeps the keys to itself', () => {
  workspaceStore.openTable(table('users'), true)
  shellStore.dialog.set('settings')
  commands.find(command => command.id === 'tab.close')!.run()
  expect(titles()).toEqual(['users'])
  shellStore.dialog.set('')
  commands.find(command => command.id === 'tab.close')!.run()
  expect(titles()).toEqual([])
})

describe('tabs', () => {
  test('a single click reuses the preview tab and a double click keeps it', () => {
    workspaceStore.openTable(table('users'))
    workspaceStore.openTable(table('products'))
    expect(titles()).toEqual(['products'])
    workspaceStore.openTable(table('products'), true)
    workspaceStore.openTable(table('customers'))
    expect(titles()).toEqual(['products', 'customers'])
    workspaceStore.openTable(table('products'))
    expect(titles()).toEqual(['products', 'customers'])
    expect(workspaceStore.activeTab()?.title).toBe('products')
  })

  test('a look is still a look after going to another database and back', async () => {
    const saved: { tabs: object[] }[] = []
    const real = agent.put
    agent.put = (async (_: string, body: never) => { saved.push(body) }) as never
    workspaceStore.connection.set({ uuid: 'c' } as ConnectionInfo)
    workspaceStore.openTable(table('users'))
    workspaceStore.openTable(table('orders'), true)
    await workspaceStore.flush()
    agent.put = real
    expect(saved.at(-1)!.tabs).toMatchObject([{ title: 'users', target: { preview: true } }, { title: 'orders' }])
    expect(saved.at(-1)!.tabs[1]).not.toHaveProperty('target.preview')
  })

  test('Close Tab closes the one in front and goes to its neighbor', () => {
    const close = commands.find(command => command.id === 'tab.close')!
    for (const name of ['a', 'b', 'c'])
      workspaceStore.openTable(table(name), true)
    workspaceStore.active.set(workspaceStore.tabs()[1]!.id)
    close.run()
    expect([titles(), workspaceStore.activeTab()?.title]).toEqual([['a', 'c'], 'c'])
    close.run()
    expect(workspaceStore.activeTab()?.title).toBe('a')
    close.run()
    expect([titles(), workspaceStore.active()]).toEqual([[], ''])
  })

  test('new queries get the next free number', () => {
    workspaceStore.connection.set({ uuid: 'c' } as ConnectionInfo)
    const create = commands.find(command => command.id === 'query.new')!
    create.run()
    create.run()
    workspaceStore.close(workspaceStore.tabs()[0]!.id)
    create.run()
    expect(titles()).toEqual(['Query 2', 'Query 1'])
    workspaceStore.connection.set(null)
  })

  test('opening a saved query reuses its tab instead of opening a second one', () => {
    const saved = { uuid: 'q-1', title: 'Late orders', body: 'SELECT 1' }
    workspaceStore.openQuery(saved)
    workspaceStore.openTable(table('orders'), true)
    workspaceStore.openQuery(saved)
    expect([titles(), workspaceStore.activeTab()?.title]).toEqual([['Late orders', 'orders'], 'Late orders'])
  })

  test('reopening a closed tab restores its SQL draft and position, and duplicating copies state', () => {
    workspaceStore.connection.set({ uuid: 'c' } as ConnectionInfo)
    workspaceStore.newQuery('SELECT * FROM orders', 'Orders SQL')
    workspaceStore.openTable(table('users'), true)
    const queryTabId = workspaceStore.tabs()[0]!.id
    workspaceStore.duplicate(queryTabId)
    expect(titles()).toEqual(['Orders SQL', 'Orders SQL Copy', 'users'])
    expect(workspaceStore.drafts[workspaceStore.tabs()[1]!.id]).toBe('SELECT * FROM orders')

    workspaceStore.close(queryTabId)
    expect(titles()).toEqual(['Orders SQL Copy', 'users'])
    expect(workspaceStore.canReopenClosed()).toBe(true)
    expect(workspaceStore.reopenClosed()).toBe(true)
    expect(titles()).toEqual(['Orders SQL', 'Orders SQL Copy', 'users'])
    expect(workspaceStore.drafts[workspaceStore.tabs()[0]!.id]).toBe('SELECT * FROM orders')
  })

  test('split view opens a companion tab, swaps cleanly, and clears on close', () => {
    workspaceStore.connection.set({ uuid: 'c' } as ConnectionInfo)
    workspaceStore.openTable(table('orders'), true)
    workspaceStore.openTable(table('users'), true)
    const [ordersTab, usersTab] = workspaceStore.tabs()
    workspaceStore.active.set(ordersTab!.id)

    workspaceStore.toggleSplit()
    expect(workspaceStore.splitTab()?.id).toBe(usersTab!.id)

    workspaceStore.swapSplit()
    expect(workspaceStore.active()).toBe(usersTab!.id)
    expect(workspaceStore.splitTab()?.id).toBe(ordersTab!.id)

    workspaceStore.close(ordersTab!.id)
    expect(workspaceStore.splitTab()).toBeUndefined()
  })
})

describe('staged changes', () => {
  test('coalesces edits on one row, drops no-ops and toggles row deletes', () => {
    changesStore.discard()
    const ref = { schema: null, name: 'orders' }
    const cols = [{ name: 'id', kind: 'number' as const }, { name: 'status', kind: 'text' as const }]
    const before = { id: '1', status: 'draft' }

    changesStore.stageUpdate(ref, ['id'], cols, before, 'status', 'paid')
    expect(changesStore.entries().length).toBe(1)
    expect(changesStore.entries()[0]!.op.after).toEqual({ status: 'paid' })

    // Reverting to original value clears the staged entry
    changesStore.stageUpdate(ref, ['id'], cols, before, 'status', 'draft')
    expect(changesStore.entries().length).toBe(0)

    // Delete replaces a pending update on the same row and toggles off when called again
    changesStore.stageUpdate(ref, ['id'], cols, before, 'status', 'paid')
    changesStore.stageDelete(ref, ['id'], cols, before)
    expect(changesStore.entries().map(e => e.op.kind)).toEqual(['delete'])
    changesStore.stageDelete(ref, ['id'], cols, before)
    expect(changesStore.entries()).toEqual([])
  })
})

describe('saved table views', () => {
  test('packs and unpacks filters with and without a custom WHERE clause', () => {
    const plain = packFilters([{ column: 'status', op: '=', value: 'paid' }])
    expect(unpackFilters(plain)).toEqual({ filters: [{ column: 'status', op: '=', value: 'paid' }], where: '' })

    const withWhere = packFilters([{ column: 'status', op: '=', value: 'paid' }], 'total > 500')
    expect(unpackFilters(withWhere)).toEqual({ filters: [{ column: 'status', op: '=', value: 'paid' }], where: 'total > 500' })
  })

  test('saves, lists, and deletes named table presets in workspaceStore', async () => {
    const realPut = agent.put
    const calls: { path: string, body: Record<string, unknown> }[] = []
    agent.put = (async (path: string, body: Record<string, unknown>) => {
      calls.push({ path, body })
      if (body.op === 'delete')
        return { ok: true }
      return { view: { ...body, uuid: 'v-1' } }
    }) as never
    try {
      workspaceStore.connection.set({ uuid: 'c-1' } as ConnectionInfo)
      workspaceStore.presets.set([])
      const saved = await workspaceStore.savePreset(
        { schema: 'main', name: 'orders' },
        'Unpaid',
        { filters: [{ column: 'status', op: '=', value: 'unpaid' }], sorts: [{ column: 'id', direction: 'desc' }], where: 'total > 0' },
      )
      expect(saved?.uuid).toBe('v-1')
      expect(workspaceStore.presetsOf({ schema: 'main', name: 'orders' }).map(p => p.name)).toEqual(['Unpaid'])
      // Default-schema lookup also resolves presets when a tab target leaves schema blank
      workspaceStore.catalog.set({ dialect: 'sqlite', schema: 'main', schemas: ['main'], routines: [], tables: [{ schema: 'main', name: 'orders', kind: 'table', rows: 0, bytes: null, comment: null, rowid: null, primaryKey: ['id'], columns: [], indexes: [], foreignKeys: [] }] } as never)
      expect(workspaceStore.tableOf({ schema: '', name: 'orders' })?.name).toBe('orders')
      expect(workspaceStore.presetsOf({ schema: '', name: 'orders' }).map(p => p.name)).toEqual(['Unpaid'])
      expect(workspaceStore.presetsOf({ schema: 'main', name: 'users' })).toEqual([])

      await workspaceStore.deletePreset('v-1')
      expect(workspaceStore.presetsOf({ schema: 'main', name: 'orders' })).toEqual([])
      expect(calls.at(-1)?.body).toEqual({ op: 'delete', uuid: 'v-1' })
    }
    finally {
      agent.put = realPut
      workspaceStore.catalog.set(null)
      workspaceStore.presets.set([])
    }
  })

  test('persists desktop preferences to SQLite across agent restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qb-prefs-'))
    const dbFile = join(dir, 'querybird.sqlite')
    try {
      initPreferencesStore(dbFile)
      await savePreferences({ appearance: 'dark', inspectorWidth: 420, rowHeight: 34 })
      closePreferencesStore()

      // Re-open on a fresh store instance (simulating full app restart)
      initPreferencesStore(dbFile)
      const loaded = await readPreferences()
      expect(loaded.appearance).toBe('dark')
      expect(loaded.inspectorWidth).toBe(420)
      expect(loaded.rowHeight).toBe(34)
    }
    finally {
      closePreferencesStore()
      Settings.useStore(new MemorySettingsStore())
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('agent connectivity listener toggles offline and online states cleanly', async () => {
  const states: boolean[] = []
  const stop = onAgentStatus(offline => states.push(offline))
  const realFetch = globalThis.fetch
  try {
    globalThis.fetch = (() => Promise.reject(new TypeError('connection refused'))) as unknown as typeof fetch
    await expect(agent.get('/connections')).rejects.toThrow('lost touch')
    globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ connections: [] }), { status: 200, headers: { 'content-type': 'application/json' } }))) as unknown as typeof fetch
    await agent.get('/connections')
    expect(states).toEqual([true, false])
  }
  finally {
    globalThis.fetch = realFetch
    stop()
  }
})
