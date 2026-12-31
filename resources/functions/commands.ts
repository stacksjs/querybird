import { componentApi } from '@stacksjs/components/component-api'
import { connectionsStore } from '../stores/connections'
import { shellStore } from '../stores/shell'
import { workspaceStore } from '../stores/workspace'
import { agent } from './agent-client'
import { closeWindow, haptic, notifyIfAway, openConnectionsWindow, openNewWindow, pickBackupPlace, pickDatabaseFile, readDroppedFileText, saveTextFile } from './desktop-bridge'
import { fileName } from './places'

/**
 * Everything the app can do, once. The menu bar, the palette and the
 * shortcuts read the same list, so they cannot disagree.
 */
export interface Command {
  id: string
  title: string
  menu: 'File' | 'View' | 'Query' | 'Go'
  /** Written `cmd+...`, which is Ctrl on Windows and Linux. A key listed here belongs to the menu, never also to the page. */
  shortcut?: string
  /** Shown beside the command in the palette, for a key another part answers to. */
  hint?: string
  /** Left out of the palette where it makes no sense. */
  when?: () => boolean
  run: () => void
}

export async function openDatabaseFile(): Promise<void> {
  const path = await pickDatabaseFile()
  if (path)
    await openFile(path)
}

const DATABASE_FILE = /\.(?:sqlite3?|db3?)$/i
const SQL_FILE = /\.sql$/i
const IMPORT_FILE = /\.(?:csv|json|ndjson|jsonl)$/i

/** Picks the first SQLite database file from a dropped list, if any. */
export function droppedDatabaseFile(paths: string[]): string | undefined {
  return paths.find(path => DATABASE_FILE.test(path.trim()))
}

/** Picks the first SQL script file from a dropped list, if any. */
export function droppedSqlFile(paths: string[]): string | undefined {
  return paths.find(path => SQL_FILE.test(path.trim()))
}

/** Picks the first CSV or JSON data file from a dropped list, if any. */
export function droppedImportFile(paths: string[]): string | undefined {
  return paths.find(path => IMPORT_FILE.test(path.trim()))
}

/** Opens a dropped SQLite file, loads a `.sql` script into a Query tab, or opens Import for `.csv`/`.json`. */
export async function openDroppedPaths(paths: string[]): Promise<void> {
  const file = droppedDatabaseFile(paths)
  if (file) {
    await openFile(file)
    return
  }
  const sqlFile = droppedSqlFile(paths)
  if (sqlFile) {
    if (!workspaceStore.connection()) {
      shellStore.say('Open a connection first to load a dropped SQL file.')
      return
    }
    const text = await readDroppedFileText(sqlFile)
    if (text === null) {
      shellStore.say('Could not read the dropped SQL file (files over 2 MB must be imported instead).')
      return
    }
    workspaceStore.newQuery(text, fileName(sqlFile))
    return
  }
  const importFile = droppedImportFile(paths)
  if (!importFile)
    return
  if (workspaceStore.activeTab()?.kind !== 'table') {
    shellStore.say('Open a table tab first, then drop a CSV or JSON file to import it.')
    return
  }
  if (workspaceStore.connection()?.access_mode === 'readonly') {
    shellStore.say('This connection is read-only, so files cannot be imported.')
    return
  }
  shellStore.subject.set({ initialPath: importFile })
  shellStore.act('import')
}

/** Opens a SQLite file, under the connection it already has if there is one. */
export async function openFile(path: string): Promise<void> {
  const known = connectionsStore.list().find(connection => connection.file_path === path)
  try {
    await workspaceStore.open(known ?? await connectionsStore.save({ engine: 'sqlite', name: fileName(path), filePath: path, environment: 'local' }))
  }
  catch (error) {
    shellStore.say((error as Error).message)
  }
}

export async function backupActiveDatabase(): Promise<void> {
  const conn = workspaceStore.connection()
  if (!conn)
    return
  const path = await pickBackupPlace(conn.name, conn.engine)
  if (!path)
    return
  shellStore.say(`Backing up ${conn.name}…`)
  const started = performance.now()
  try {
    const res = await agent.post<{ bytes: number, ms: number, path: string }>(`/connections/${conn.uuid}/backup`, { path })
    const kb = Math.max(1, Math.round(res.bytes / 1024))
    haptic('success')
    notifyIfAway('Backup complete', `${conn.name} saved to ${fileName(res.path)} (${kb.toLocaleString()} KB)`, performance.now() - started)
    shellStore.say(`Backup saved to ${fileName(res.path)} (${kb.toLocaleString()} KB).`)
  }
  catch (error) {
    haptic('error')
    shellStore.say((error as Error).message)
  }
}

export async function exportDiagnostics(): Promise<void> {
  try {
    const { diagnostics } = await agent.get<{ diagnostics: Record<string, unknown> }>('/diagnostics')
    const stamp = new Date().toISOString().slice(0, 10)
    const saved = await saveTextFile(`querybird-diagnostics-${stamp}.json`, `${JSON.stringify(diagnostics, null, 2)}\n`, 'json')
    if (saved)
      shellStore.say('Exported sanitized diagnostics (no passwords, paths, or row data).')
  }
  catch (error) {
    shellStore.say((error as Error).message)
  }
}

let cachedCommands: Command[] | undefined
let cachedById: Map<string, Command> | undefined
let cachedByShortcut: Map<string, Command> | undefined

export function shellCommands(): Command[] {
  if (cachedCommands)
    return cachedCommands
  const connected = (): boolean => workspaceStore.connection() !== null
  const inQuery = (): boolean => workspaceStore.activeTab()?.kind === 'query'
  const inTab = (): boolean => workspaceStore.active() !== ''
  const act = (name: string) => (): void => shellStore.act(name)
  const commands: Command[] = [
    { id: 'connection.new', title: 'New Connection…', menu: 'File', shortcut: 'cmd+n', run: () => shellStore.show('connection') },
    { id: 'window.connections', title: 'Connections Window…', menu: 'File', shortcut: 'cmd+shift+o', run: () => void openConnectionsWindow() },
    { id: 'stacks.sync', title: 'Scan & Sync Stacks Apps', menu: 'File', run: () => void connectionsStore.syncStacksApps(true).then(res => shellStore.say(`Scanned ${res.scannedProjects} Stacks apps: added ${res.createdConnections}, linked ${res.linkedConnections}.`)).catch(error => shellStore.say((error as Error).message)) },
    { id: 'window.new', title: 'New Window', menu: 'File', shortcut: 'cmd+shift+n', run: () => void openNewWindow() },
    { id: 'file.open', title: 'Open Database File…', menu: 'File', shortcut: 'cmd+o', run: () => void openDatabaseFile() },
    { id: 'query.new', title: 'New Query', menu: 'File', shortcut: 'cmd+t', when: connected, run: () => connected() && workspaceStore.newQuery() },
    { id: 'table.new', title: 'New Table…', menu: 'File', when: () => connected() && workspaceStore.connection()?.access_mode !== 'readonly' && workspaceStore.connection()?.engine !== 'redis' && workspaceStore.connection()?.engine !== 'dynamodb', run: () => shellStore.show('create-table') },
    { id: 'table.import', title: 'Import CSV or JSON…', menu: 'File', when: () => workspaceStore.activeTab()?.kind === 'table' && workspaceStore.connection()?.access_mode !== 'readonly', run: act('import') },
    { id: 'export', title: 'Export…', menu: 'File', shortcut: 'cmd+e', when: inTab, run: act('export') },
    { id: 'database.backup', title: 'Backup Database…', menu: 'File', when: () => { const e = workspaceStore.connection()?.engine; return e === 'sqlite' || e === 'postgres' || e === 'mysql' || e === 'mariadb' }, run: () => void backupActiveDatabase() },
    { id: 'database.restore', title: 'Restore Database…', menu: 'File', when: () => { const c = workspaceStore.connection(); return Boolean(c && c.access_mode !== 'readonly' && (c.engine === 'sqlite' || c.engine === 'postgres' || c.engine === 'mysql' || c.engine === 'mariadb')) }, run: () => shellStore.show('restore') },
    {
      id: 'tab.close',
      title: 'Close Tab',
      menu: 'File',
      shortcut: 'cmd+w',
      when: inTab,
      // With nothing left to close, the same key closes the window, as in every other Mac app with tabs.
      run: () => workspaceStore.active() ? workspaceStore.close(workspaceStore.active()) : closeWindow(),
    },
    { id: 'tab.reopen', title: 'Reopen Closed Tab', menu: 'File', shortcut: 'cmd+shift+t', when: () => connected() && workspaceStore.canReopenClosed(), run: () => workspaceStore.reopenClosed() },
    { id: 'tab.duplicate', title: 'Duplicate Tab', menu: 'File', when: inTab, run: () => workspaceStore.active() && workspaceStore.duplicate(workspaceStore.active()) },
    { id: 'connection.leave', title: 'Close Connection', menu: 'File', when: connected, run: () => void workspaceStore.leave() },
    { id: 'window.close', title: 'Close Window', menu: 'File', shortcut: 'cmd+shift+w', run: closeWindow },

    { id: 'refresh', title: 'Refresh', menu: 'View', shortcut: 'cmd+r', when: connected, run: () => refresh() },
    { id: 'filter', title: 'Filter Rows', menu: 'View', shortcut: 'cmd+f', when: () => workspaceStore.activeTab()?.kind === 'table', run: act('filter') },
    { id: 'table.jump-column', title: 'Jump to Column…', menu: 'View', shortcut: 'cmd+g', when: () => workspaceStore.activeTab()?.kind === 'table', run: act('jump-column') },
    { id: 'database.search', title: 'Search Across All Tables…', menu: 'View', shortcut: 'cmd+shift+g', when: () => Boolean(workspaceStore.connection() && workspaceStore.connection()?.engine !== 'redis' && workspaceStore.connection()?.engine !== 'dynamodb'), run: () => shellStore.show('global-search') },
    { id: 'sidebar.filter', title: 'Filter Tables in Sidebar', menu: 'View', shortcut: 'cmd+shift+l', when: connected, run: act('focus-sidebar-filter') },
    { id: 'table.toggle-structure', title: 'Toggle Data and Structure', menu: 'View', shortcut: 'cmd+shift+d', when: () => { const k = workspaceStore.activeTab()?.kind; return k === 'table' || k === 'structure' }, run: () => toggleDataStructure() },
    { id: 'view.split', title: 'Toggle Split View', menu: 'View', shortcut: 'cmd+d', when: inTab, run: () => workspaceStore.toggleSplit() },
    { id: 'sidebar.toggle', title: 'Show or Hide Sidebar', menu: 'View', hint: 'Alt+Shift+B', run: () => shellStore.sidebarOpen.set(!shellStore.sidebarOpen()) },
    { id: 'inspector.toggle', title: 'Show or Hide Row Details', menu: 'View', shortcut: 'cmd+i', run: () => shellStore.inspectorOpen.set(!shellStore.inspectorOpen()) },
    { id: 'assistant.toggle', title: 'Show or Hide AI Assistant', menu: 'View', shortcut: 'cmd+shift+a', when: connected, run: () => connected() && shellStore.assistantOpen.set(!shellStore.assistantOpen()) },
    { id: 'server.processes', title: 'Server Processes and Maintenance', menu: 'View', when: connected, run: () => connected() && workspaceStore.openProcesses() },
    { id: 'transfers.open', title: 'Transfers and Backups', menu: 'View', when: connected, run: () => connected() && shellStore.show('transfers') },
    { id: 'schema.diff', title: 'Schema History and Diff', menu: 'View', when: () => Boolean(workspaceStore.connection() && workspaceStore.connection()?.engine !== 'redis' && workspaceStore.connection()?.engine !== 'dynamodb'), run: () => workspaceStore.openSchemaDiff() },
    { id: 'help.shortcuts', title: 'Keyboard Shortcuts', menu: 'View', hint: '?', run: () => shellStore.show('shortcuts') },
    { id: 'help.diagnostics', title: 'Export Sanitized Diagnostics…', menu: 'View', run: () => void exportDiagnostics() },

    { id: 'query.run', title: 'Run Statement', menu: 'Query', hint: 'Mod+Enter', when: inQuery, run: act('run') },
    { id: 'query.all', title: 'Run Everything', menu: 'Query', hint: 'Shift+Mod+Enter', when: inQuery, run: act('run-all') },
    { id: 'query.explain', title: 'Explain Statement', menu: 'Query', when: inQuery, run: act('explain') },
    { id: 'query.stop', title: 'Stop', menu: 'Query', shortcut: 'cmd+.', when: inTab, run: act('stop') },
    { id: 'query.format', title: 'Format', menu: 'Query', shortcut: 'cmd+shift+f', when: inQuery, run: act('format') },
    { id: 'query.save', title: 'Save Query or Review Changes', menu: 'Query', shortcut: 'cmd+s', when: inTab, run: () => inQuery() ? shellStore.act('save') : shellStore.act('review') },
    { id: 'query.save-as', title: 'Save Query As…', menu: 'Query', shortcut: 'cmd+shift+s', when: inQuery, run: act('save-as') },
    { id: 'table.as-query', title: 'Open Table as Query', menu: 'Query', when: () => workspaceStore.activeTab()?.kind === 'table', run: act('as-query') },
    { id: 'query.history', title: 'History', menu: 'Query', shortcut: 'cmd+y', when: connected, run: () => connected() && componentApi<{ open: () => void }>('qb-history')?.open() },

    { id: 'palette.open', title: 'Open Anything…', menu: 'Go', shortcut: 'cmd+p', run: () => componentApi<{ open: () => void }>('qb-palette')?.open() },
    { id: 'palette.connections', title: 'Switch Connection…', menu: 'Go', shortcut: 'cmd+k', run: () => componentApi<{ open: () => void }>('qb-connections-palette')?.open() },
    { id: 'tab.next', title: 'Next Tab', menu: 'Go', shortcut: 'cmd+shift+]', when: inTab, run: () => step(1) },
    { id: 'tab.previous', title: 'Previous Tab', menu: 'Go', shortcut: 'cmd+shift+[', when: inTab, run: () => step(-1) },
  ]
  // While a dialog is open the rest of the window waits, also for keys and the menu bar.
  cachedCommands = commands.map(command => command.id === 'window.close' ? command : { ...command, run: () => shellStore.dialog() ? undefined : command.run() })
  cachedById = new Map(cachedCommands.map(command => [command.id, command]))
  cachedByShortcut = new Map(cachedCommands.filter(c => c.shortcut).map(c => [c.shortcut!, c]))
  return cachedCommands
}

export function commandById(id: string): Command | undefined {
  if (!cachedById)
    shellCommands()
  return cachedById!.get(id)
}

export function commandByShortcut(shortcut: string): Command | undefined {
  if (!cachedByShortcut)
    shellCommands()
  return cachedByShortcut!.get(shortcut)
}

function refresh(): void {
  if (!workspaceStore.connection())
    return void connectionsStore.load()
  if (workspaceStore.phase() !== 'open')
    return void workspaceStore.connect()
  workspaceStore.refresh().then(() => shellStore.act('refresh'), error => shellStore.say(error.message))
}

function toggleDataStructure(): void {
  const tab = workspaceStore.activeTab()
  if (!tab?.target)
    return
  if (tab.kind === 'table')
    workspaceStore.openStructure(tab.target)
  else if (tab.kind === 'structure')
    workspaceStore.openTable(tab.target, true)
}

function step(by: number): void {
  const tabs = workspaceStore.tabs()
  const index = tabs.findIndex(tab => tab.id === workspaceStore.active())
  if (index >= 0)
    workspaceStore.active.set(tabs[(index + by + tabs.length) % tabs.length]!.id)
}

/** The command a key press asks for, written the way shortcuts are written here. */
export function pressed(event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): string | undefined {
  if (!(event.metaKey || event.ctrlKey) || event.altKey)
    return
  const key = event.code.startsWith('Bracket') ? (event.code === 'BracketLeft' ? '[' : ']') : event.key.toLowerCase()
  return `cmd+${event.shiftKey ? 'shift+' : ''}${key}`
}
