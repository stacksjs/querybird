import type { Catalog, CatalogTable } from 'bun-query-builder/inspect'
import type { ConnectionInfo } from '../../resources/stores/connections'
import { describe, expect, test } from 'bun:test'
import { cleanPreferences } from '../../app/QueryBird/preferences'
import { droppedDatabaseFile, droppedImportFile, droppedSqlFile, pressed, shellCommands } from '../../resources/functions/commands'
import { formatNativeShortcut } from '../../resources/functions/desktop-bridge'
import { detectImageMimeFromBase64 } from '../../resources/functions/desktop-bridge'
import { ago, plural } from '../../resources/functions/places'
import { connectionGroups, databaseGroups, filterTreeGroups } from '../../resources/functions/sidebar-groups'

const table = (schema: string, name: string, kind = 'table', rows: number | null = 1): CatalogTable => ({ schema, name, kind, rows }) as unknown as CatalogTable

describe('commands', () => {
  test('no two answer to the same key, and none takes one the editor needs', () => {
    const keys = shellCommands().map(command => command.shortcut).filter(key => key !== undefined)
    expect(new Set(keys).size).toBe(keys.length)
    const editor = ['cmd+enter', 'cmd+shift+enter', 'cmd+z', 'cmd+shift+z', 'cmd+/', 'cmd+a', 'cmd+c', 'cmd+v', 'cmd+x']
    expect(keys.filter(key => editor.includes(key))).toEqual([])
    expect(keys.filter(key => ['cmd+m', 'cmd+q', 'cmd+h', 'cmd+,'].includes(key))).toEqual([])
  })

  test('a key press is written the way shortcuts are', () => {
    const press = (key: string, code: string, held: object) => pressed({ key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...held })
    expect(press('F', 'KeyF', { metaKey: true, shiftKey: true })).toBe('cmd+shift+f')
    expect(press('}', 'BracketRight', { ctrlKey: true, shiftKey: true })).toBe('cmd+shift+]')
    expect(press('f', 'KeyF', {})).toBeUndefined()
  })

  test('dropped files pick SQLite databases, SQL scripts, and CSV/JSON imports cleanly', () => {
    expect(droppedDatabaseFile(['/tmp/notes.txt', '/tmp/Shop.SQLITE3', '/tmp/other.db'])).toBe('/tmp/Shop.SQLITE3')
    expect(droppedDatabaseFile(['/tmp/notes.txt'])).toBeUndefined()
    expect(droppedSqlFile(['/tmp/readme.md', '/tmp/Migration.SQL'])).toBe('/tmp/Migration.SQL')
    expect(droppedSqlFile(['/tmp/notes.txt'])).toBeUndefined()
    expect(droppedImportFile(['/tmp/notes.txt', '/tmp/Orders.CSV'])).toBe('/tmp/Orders.CSV')
    expect(droppedImportFile(['/tmp/rows.json'])).toBe('/tmp/rows.json')
    expect(droppedImportFile(['/tmp/notes.txt'])).toBeUndefined()
  })

  test('formats menu shortcuts for Craft native NSMenu bindings', () => {
    expect(formatNativeShortcut('Mod+C')).toBe('cmd+c')
    expect(formatNativeShortcut('Shift+Mod+C')).toBe('cmd+shift+c')
    expect(formatNativeShortcut('Shift+Mod+N')).toBe('cmd+shift+n')
    expect(formatNativeShortcut(undefined)).toBeUndefined()
  })
})

describe('the sidebar', () => {
  test('the main schema first and open, others in groups of their own', () => {
    const catalog = { schema: 'public', tables: [table('audit', 'log'), table('public', 'orders', 'table', null), table('public', 'daily', 'materialized-view'), table('public', 'events', 'partition')] } as unknown as Catalog
    const groups = databaseGroups(catalog, [{ uuid: 'q', title: 'Late orders', body: '' }, { uuid: 'f', title: 'Starred', body: '', favorite: true }])
    expect(groups.map(group => [group.label, group.expanded, group.items.map(item => item.label)])).toEqual([
      ['Tables', true, ['orders', 'events']],
      ['Views', true, ['daily']],
      ['audit tables', false, ['log']],
      ['Saved queries', true, ['Starred', 'Late orders']],
    ])
    expect(groups[3]!.items.map(item => item.icon)).toEqual(['i-hugeicons-star', 'i-hugeicons-source-code'])
    expect(groups[0]!.items[0]!.count).toBeUndefined()
    expect(databaseGroups(null, [])).toEqual([])
  })

  test('lists only the environments that are used, plus user connection groups', () => {
    const connections = [
      { environment: 'local', connection_group_id: 1 },
      { environment: 'production', connection_group_id: 2 },
      { environment: 'local', connection_group_id: 1 },
    ] as ConnectionInfo[]
    const folders = [
      { id: 1, uuid: 'g-1', name: 'Client A' },
      { id: 2, uuid: 'g-2', name: 'Infra' },
    ]
    const tree = connectionGroups(connections, folders)
    expect(tree[0]!.items.map(item => [item.label, item.count])).toEqual([['All', 3], ['Local', 2], ['Production', 1]])
    expect(tree[1]!.label).toBe('Groups')
    expect(tree[1]!.items.map(item => [item.id, item.label, item.count])).toEqual([
      ['group:1', 'Client A', 2],
      ['group:2', 'Infra', 1],
    ])
  })

  test('instant sidebar filter matches words across schemas and expands matching groups', () => {
    const catalog = { schema: 'public', tables: [table('audit', 'order_events'), table('public', 'orders'), table('public', 'customers')] } as unknown as Catalog
    const groups = databaseGroups(catalog, [{ uuid: 'q', title: 'Late orders', body: '' }])
    expect(filterTreeGroups(groups, '')).toBe(groups)
    const narrowed = filterTreeGroups(groups, 'ord')
    expect(narrowed.map(g => [g.label, g.expanded, g.items.map(i => i.label)])).toEqual([
      ['Tables', true, ['orders']],
      ['audit tables', true, ['order_events']],
      ['Saved queries', true, ['Late orders']],
    ])
    expect(filterTreeGroups(groups, 'audit event').map(g => g.items.map(i => i.label))).toEqual([['order_events']])
  })

  test('favorite tables render in a top Favorites group above Tables', () => {
    const catalog = { schema: 'public', tables: [table('public', 'orders'), table('public', 'users'), table('audit', 'logs')] } as unknown as Catalog
    const groups = databaseGroups(catalog, [], { isStacksProject: false, favorites: ['table:public:users', 'table:audit:logs', 'table:public:missing'] })
    expect(groups[0]!.label).toBe('Favorites')
    expect(groups[0]!.expanded).toBe(true)
    expect(groups[0]!.items.map(i => [i.label, i.icon])).toEqual([
      ['users', 'i-hugeicons-star'],
      ['logs', 'i-hugeicons-star'],
    ])
  })

  test('groups saved queries into folders and surfaces database routines', () => {
    const catalog = {
      schema: 'public',
      tables: [table('public', 'orders')],
      routines: [{ schema: 'public', name: 'calc_tax', kind: 'function', arguments: 'amount int', returns: 'int', definition: 'SELECT amount * 0.1' }],
    } as unknown as Catalog
    const groups = databaseGroups(
      catalog,
      [
        { uuid: 'q1', title: 'Loose query', body: 'SELECT 1' },
        { uuid: 'q2', title: 'Monthly revenue', body: 'SELECT 2', query_folder_id: 7 },
      ],
      { isStacksProject: false, queryFolders: [{ id: 7, uuid: 'f-1', name: 'Reports' }] },
    )
    expect(groups.map(g => g.label)).toEqual(['Tables', 'Functions & Procedures', 'Saved queries', 'Reports'])
    expect(groups[1]!.items[0]!.label).toBe('calc_tax')
    expect(groups[3]!.items[0]!.label).toBe('Monthly revenue')
  })

  test('groups Stacks app tables by model dashboardSection when declared', () => {
    const groups = databaseGroups(
      {
        dialect: 'sqlite', version: '3', schema: 'main', schemas: ['main'], routines: [],
        tables: [
          { schema: 'main', name: 'orders', kind: 'table', rows: 10, bytes: null, comment: null, columns: [], primaryKey: ['id'], foreignKeys: [], indexes: [], rowid: null },
          { schema: 'main', name: 'products', kind: 'table', rows: 20, bytes: null, comment: null, columns: [], primaryKey: ['id'], foreignKeys: [], indexes: [], rowid: null },
          { schema: 'main', name: 'customers', kind: 'table', rows: 5, bytes: null, comment: null, columns: [], primaryKey: ['id'], foreignKeys: [], indexes: [], rowid: null },
        ],
      },
      [],
      { isStacksProject: true, sections: { orders: 'Commerce', products: 'Commerce' } },
    )
    expect(groups.map(g => g.label)).toEqual(['Commerce', 'Other tables', 'Project'])
    expect(groups[0]!.items.map(i => i.label)).toEqual(['orders', 'products'])
    expect(groups[1]!.items.map(i => i.label)).toEqual(['customers'])
  })
})

test('settings keep only values that make sense', () => {
  expect(cleanPreferences({ appearance: 'pink', rowHeight: 900, editorSize: 'x', completion: 'yes', queryLimit: -5, prodRelockMinutes: 500, inspectorWidth: 9999, other: 1 })).toEqual({ rowHeight: 34, editorSize: 13, completion: false, queryLimit: 0, prodRelockMinutes: 120, inspectorWidth: 560 })
})

test('detectImageMimeFromBase64 identifies PNG/JPEG/GIF/WebP and rejects SVG/HTML', () => {
  const pngB64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]).toString('base64')
  const jpegB64 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]).toString('base64')
  const gifB64 = Buffer.from('GIF89a\x01\x00\x01\x00', 'binary').toString('base64')
  const webpB64 = Buffer.from('RIFF\x24\x00\x00\x00WEBP', 'binary').toString('base64')
  const svgB64 = Buffer.from('<svg onload=alert(1)></svg>', 'utf8').toString('base64')
  expect(detectImageMimeFromBase64(pngB64)).toBe('image/png')
  expect(detectImageMimeFromBase64(jpegB64)).toBe('image/jpeg')
  expect(detectImageMimeFromBase64(gifB64)).toBe('image/gif')
  expect(detectImageMimeFromBase64(webpB64)).toBe('image/webp')
  expect(detectImageMimeFromBase64(svgB64)).toBeNull()
})

test('times and counts read naturally', () => {
  const now = Date.parse('2026-12-30T12:00:00Z')
  expect(['2026-12-30T11:59:30Z', '2026-12-30T11:15:00Z', '2026-12-29T13:00:00Z', '2026-12-20T12:00:00Z', undefined].map(time => ago(time, now))).toEqual(['just now', '45 min ago', '23 h ago', '10 d ago', ''])
  expect([plural(1, 'row'), plural(1200, 'row')]).toEqual(['1 row', '1,200 rows'])
})
