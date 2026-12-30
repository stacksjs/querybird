import type { MenuItem } from '@stacksjs/desktop/browser'
import type { Command } from './commands'
import { menu, standardMenus } from '@stacksjs/desktop/browser'

/**
 * What the page asks of the window around it, in one place. In a browser
 * there is no window to ask, and every call does nothing.
 */
interface CraftWindow {
  window?: {
    close?: () => Promise<void>
    setAppearance?: (mode: 'light' | 'dark' | 'system') => Promise<void>
  }
}

function craftWindow(): CraftWindow['window'] {
  return (globalThis as { craft?: CraftWindow }).craft?.window
}

/** The material behind the sidebar follows the app's theme, not the system's, or its text loses contrast. */
export function matchWindowAppearance(dark: boolean): void {
  void craftWindow()?.setAppearance?.(dark ? 'dark' : 'light')?.catch(() => {})
}

export function closeWindow(): void {
  void craftWindow()?.close?.()?.catch(() => {})
}

/**
 * The whole menu bar. Craft's own takes Cmd+W for closing the window and
 * Cmd+R for reloading the page, which would throw away open tabs, so neither
 * may come back: `standardMenus.window()` is left out because it claims Cmd+W.
 */
export async function installMenus(commands: Command[]): Promise<void> {
  if (!craftWindow())
    return
  const items = (name: Command['menu']): MenuItem[] => commands
    .filter(command => command.menu === name)
    .map(({ id, title, shortcut, run }) => ({ id, label: title, shortcut, onClick: run }))

  await menu.set({
    menus: [
      ...standardMenus.leading('QueryBird'),
      { label: 'File', items: items('File') },
      { label: 'View', items: [...items('View'), { separator: true }, { label: 'Enter Full Screen', role: 'fullscreen' }] },
      { label: 'Window', items: [{ label: 'Minimize', role: 'minimize', shortcut: 'cmd+m' }, { label: 'Zoom', role: 'zoom' }, { separator: true }, { label: 'Bring All to Front', role: 'front' }] },
    ],
  })
}
