import type { MenuItem } from '@stacksjs/desktop/browser'
import type { Command } from './commands'
import { menu, showOpenDialog, showSaveDialog, standardMenus } from '@stacksjs/desktop/browser'

/**
 * What the page asks of the window around it, in one place. In a browser
 * there is no window to ask, and every call does nothing.
 */
interface CraftWindow {
  window?: {
    close?: () => Promise<void>
    setAppearance?: (mode: 'light' | 'dark' | 'system') => Promise<void>
    setMinSize?: (width: number, height: number) => Promise<void>
  }
}

function craftWindow(): CraftWindow['window'] {
  return (globalThis as { craft?: CraftWindow }).craft?.window
}

/** Whether a menu bar answers to the shortcuts. Without one the page does. */
export const hasMenuBar = (): boolean => craftWindow() !== undefined

/** The material behind the sidebar follows the app's theme, not the system's, or its text loses contrast. */
export function matchWindowAppearance(dark: boolean): void {
  void craftWindow()?.setAppearance?.(dark ? 'dark' : 'light')?.catch(() => {})
}

export function closeWindow(): void {
  void craftWindow()?.close?.()?.catch(() => {})
}

/** Below this the card has no room for a table and its details. */
export function keepWindowUsable(): void {
  void craftWindow()?.setMinSize?.(960, 600)?.catch(() => {})
}

export async function pickDatabaseFile(): Promise<string | undefined> {
  const { canceled, filePaths } = await showOpenDialog({ title: 'Open a SQLite database', filters: [{ name: 'SQLite databases', extensions: ['sqlite', 'sqlite3', 'db', 'db3'] }] })
  return canceled ? undefined : filePaths[0]
}

export async function pickPlaceFor(name: string, extension: string): Promise<string | undefined> {
  const { canceled, filePath } = await showSaveDialog({ title: 'Export', defaultPath: `${name}.${extension}`, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })
  if (canceled || !filePath)
    return
  return /\.[^\\/.]+$/.test(filePath) ? filePath : `${filePath}.${extension}`
}

/**
 * The whole menu bar. Craft's own takes Cmd+W for closing the window and
 * Cmd+R for reloading the page, which would throw away open tabs, so neither
 * may come back: `standardMenus.window()` is left out because it claims Cmd+W.
 */
export async function installMenus(commands: Command[], settings: () => void): Promise<void> {
  if (!hasMenuBar())
    return
  const items = (name: Command['menu']): MenuItem[] => commands
    .filter(command => command.menu === name)
    .map(({ id, title, shortcut, run }) => ({ id, label: title, shortcut, onClick: run }))

  // The app's own menu, then File before Edit, where every Mac app has it.
  const [app, ...editing] = standardMenus.leading('QueryBird', { settings })
  await menu.set({
    menus: [
      app!,
      { label: 'File', items: items('File') },
      ...editing,
      { label: 'View', items: [...items('View'), { separator: true }, { label: 'Enter Full Screen', role: 'fullscreen' }] },
      { label: 'Query', items: items('Query') },
      { label: 'Go', items: items('Go') },
      { label: 'Window', items: [{ label: 'Minimize', role: 'minimize', shortcut: 'cmd+m' }, { label: 'Zoom', role: 'zoom' }, { separator: true }, { label: 'Bring All to Front', role: 'front' }] },
    ],
  })
}
