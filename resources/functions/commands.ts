import { shellStore } from '../stores/shell'

/**
 * Everything the app can do, once. The menu bar reads this list now; the
 * palette, right-click menus and shortcut help will read the same one.
 */
export interface Command {
  id: string
  title: string
  menu: 'File' | 'View'
  /** Written `cmd+...`, which is Ctrl on Windows and Linux. A key listed here belongs to the menu, never also to the page. */
  shortcut?: string
  run: () => void
}

export function shellCommands(closeWindow: () => void): Command[] {
  return [
    { id: 'query.new', title: 'New Query', menu: 'File', shortcut: 'cmd+t', run: () => shellStore.newQuery() },
    {
      id: 'tab.close',
      title: 'Close Tab',
      menu: 'File',
      shortcut: 'cmd+w',
      // With nothing left to close, the same key closes the window, as in every other Mac app with tabs.
      run: () => shellStore.activeTab() ? shellStore.close(shellStore.activeTab()) : closeWindow(),
    },
    { id: 'window.close', title: 'Close Window', menu: 'File', shortcut: 'cmd+shift+w', run: closeWindow },
    { id: 'sidebar.toggle', title: 'Show or Hide Sidebar', menu: 'View', run: () => shellStore.sidebarOpen.set(!shellStore.sidebarOpen()) },
    { id: 'inspector.toggle', title: 'Show or Hide Row Details', menu: 'View', shortcut: 'cmd+i', run: () => shellStore.inspectorOpen.set(!shellStore.inspectorOpen()) },
  ]
}
