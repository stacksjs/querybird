import type { MenuItem } from '@stacksjs/desktop/browser'
import type { Command } from './commands'
import { fileDrop, menu, showOpenDialog, showSaveDialog, standardMenus } from '@stacksjs/desktop/browser'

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

/** Watches files dropped onto the Craft window. */
export function watchFileDrop(onPaths: (paths: string[]) => void): () => void {
  if (!hasMenuBar())
    return () => {}
  try {
    return fileDrop.onDrop(onPaths)
  }
  catch {
    return () => {}
  }
}

const LANDMARKS = [
  { root: '#qb-tree, .qb-sidebar-top', target: '#qb-tree [tabindex="0"], #qb-tree button, .qb-search' },
  { root: '#qb-tabs', target: '#qb-tabs [role="tab"][aria-selected="true"], #qb-tabs [role="tab"]' },
  { root: '#qb-panel, .qb-connections', target: '#qb-panel [contenteditable="true"], #qb-panel [role="grid"], .qb-connections-bar input, #qb-panel button' },
  { root: '.qb-side', target: '.qb-inspector button, .qb-inspector' },
] as const

/** F6 moves keyboard focus between sidebar, tabs, content and inspector. */
export function focusLandmark(step: 1 | -1): void {
  if (typeof document === 'undefined')
    return
  const visible = LANDMARKS.map(({ root, target }) => {
    const container = document.querySelector<HTMLElement>(root)
    const element = document.querySelector<HTMLElement>(target)
    return container && element && element.offsetParent !== null ? { container, element } : null
  }).filter((entry): entry is { container: HTMLElement, element: HTMLElement } => entry !== null)
  if (!visible.length)
    return
  const active = document.activeElement
  const current = visible.findIndex(({ container, element }) => container.contains(active) || element === active)
  const next = current < 0 ? (step > 0 ? 0 : visible.length - 1) : (current + step + visible.length) % visible.length
  const target = visible[next]!.element
  if (!target.hasAttribute('tabindex') && target.tagName === 'ASIDE')
    target.setAttribute('tabindex', '-1')
  target.focus()
}

export async function pickDatabaseFile(): Promise<string | undefined> {
  const { canceled, filePaths } = await showOpenDialog({ title: 'Open a SQLite database', filters: [{ name: 'SQLite databases', extensions: ['sqlite', 'sqlite3', 'db', 'db3'] }] })
  return canceled ? undefined : filePaths[0]
}

export async function pickImportFile(): Promise<string | undefined> {
  const { canceled, filePaths } = await showOpenDialog({ title: 'Choose a CSV or JSON file to import', filters: [{ name: 'CSV and JSON', extensions: ['csv', 'json'] }] })
  return canceled ? undefined : filePaths[0]
}

export async function pickPlaceFor(name: string, extension: string): Promise<string | undefined> {
  const { canceled, filePath } = await showSaveDialog({ title: 'Export', defaultPath: `${name}.${extension}`, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })
  if (canceled || !filePath)
    return
  return /\.[^\\/.]+$/.test(filePath) ? filePath : `${filePath}.${extension}`
}

export function readStudioPalette(): { canvas: string, surface: string, border: string, text: string, muted: string, accent: string } {
  const styles = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null
  const pick = (name: string, fallback: string): string => styles?.getPropertyValue(name).trim() || fallback
  return {
    canvas: pick('--qb-canvas', '#ffffff'),
    surface: pick('--qb-surface', '#f6f7f9'),
    border: pick('--qb-border', '#d8dde6'),
    text: pick('--qb-text', '#111827'),
    muted: pick('--qb-muted', '#6b7280'),
    accent: pick('--qb-accent', '#2563eb'),
  }
}

export function downloadSvgFile(filename: string, svgText: string): void {
  const blob = new Blob([svgText], { type: 'image/svg+xml' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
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
