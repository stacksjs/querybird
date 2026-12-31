import type { ContextMenuItem, MenuItem } from '@stacksjs/desktop/browser'
import type { Command } from './commands'
import { clipboard, contextMenu, fileDrop, fs, haptics, menu, nativeWindow, notifications, openSettingsWindow, preloadSettingsWindow, shell, showOpenDialog, showSaveDialog, standardMenus, updater } from '@stacksjs/desktop/browser'

/**
 * What the page asks of the window around it, in one place. In a browser
 * there is no window to ask, and every call does nothing.
 */
interface CraftWindow {
  window?: {
    close?: () => Promise<void>
    setAppearance?: (mode: 'light' | 'dark' | 'system') => Promise<void>
    setMinSize?: (width: number, height: number) => Promise<void>
    setTitle?: (title: string) => Promise<void>
  }
}

export type NativeMenuEntry = { label: string, run?: () => void, shortcut?: string, checked?: boolean, danger?: boolean, disabled?: boolean, children?: NativeMenuEntry[] } | { separator: true }
export type WindowSyncTopic = 'connections' | 'preferences' | 'queries'

function craftWindow(): CraftWindow['window'] {
  return (globalThis as { craft?: CraftWindow }).craft?.window
}

/** Whether a menu bar answers to the shortcuts. Without one the page does. */
export const hasMenuBar = (): boolean => craftWindow() !== undefined

/** The material behind the sidebar follows the app's theme, not the system's, or its text loses contrast. */
export function matchWindowAppearance(dark: boolean): void {
  void craftWindow()?.setAppearance?.(dark ? 'dark' : 'light')?.catch(() => {})
}

/** Updates both the native OS title bar / Mission Control title and the browser tab title. */
export function setWindowTitle(title: string): void {
  if (typeof document !== 'undefined' && document.title !== title)
    document.title = title
  if (!hasMenuBar())
    return
  if (nativeWindow.available)
    void nativeWindow.setTitle(title).catch(() => {})
  else
    void craftWindow()?.setTitle?.(title)?.catch(() => {})
}

export function closeWindow(): void {
  void craftWindow()?.close?.()?.catch(() => {})
}

/** Below this the card has no room for a table and its details. */
export function keepWindowUsable(): void {
  void craftWindow()?.setMinSize?.(960, 600)?.catch(() => {})
}

/** Reads `?connection=<uuid>` when this window was opened for a specific database. */
export function initialConnectionParam(): string | null {
  if (typeof location === 'undefined')
    return null
  try {
    return new URLSearchParams(location.search).get('connection')
  }
  catch {
    return null
  }
}

/** True when this window was opened as a dedicated TablePlus-style Connections Manager window (`?view=connections`). */
export function isConnectionsWindow(): boolean {
  if (typeof location === 'undefined')
    return false
  try {
    return new URLSearchParams(location.search).get('view') === 'connections'
  }
  catch {
    return false
  }
}

/** Opens or focuses the dedicated Connections Window (TablePlus-style) without closing active workspace windows. */
export async function openConnectionsWindow(): Promise<boolean> {
  if (typeof location === 'undefined')
    return false
  const url = `${location.origin}/?view=connections`
  if (hasMenuBar() && nativeWindow.available) {
    await nativeWindow.open({
      name: 'querybird-connections',
      url,
      title: 'Connections - QueryBird',
      width: 980,
      height: 680,
      minWidth: 760,
      minHeight: 520,
      titlebarHidden: true,
      webWindowMaterial: true,
      chromeControls: false,
      persistentStorage: true,
    })
    return true
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, 'querybird-connections', 'noopener')
    return true
  }
  return false
}

const DYNAMIC_ICON_STYLE_ID = 'qb-model-icons'

/** Injects or clears dynamic Iconify CSS rules resolved from a connected Stacks project's models. */
export function applyDynamicIconCss(css: string): void {
  if (typeof document === 'undefined')
    return
  let style = document.getElementById(DYNAMIC_ICON_STYLE_ID) as HTMLStyleElement | null
  if (!css) {
    if (style)
      style.textContent = ''
    return
  }
  if (!style) {
    style = document.createElement('style')
    style.id = DYNAMIC_ICON_STYLE_ID
    document.head.appendChild(style)
  }
  if (style.textContent !== css)
    style.textContent = css
}

/** Reads `?pane=<section>` when the standalone Settings window is opened to a specific pane. */
export function initialPaneParam(): string {
  if (typeof location === 'undefined')
    return ''
  try {
    return new URLSearchParams(location.search).get('pane') ?? ''
  }
  catch {
    return ''
  }
}

/** Keeps `?pane=<section>` synced in the standalone Settings URL without pushing browser history entries. */
export function syncPaneParam(pane: string): void {
  if (typeof location === 'undefined' || typeof history === 'undefined')
    return
  try {
    const url = new URL(location.href)
    if (url.searchParams.get('pane') === pane)
      return
    url.searchParams.set('pane', pane)
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }
  catch { /* ignore */ }
}
/** Opens a new native Craft window (or focuses the existing one for a given connection). */
export async function openNewWindow(connection?: { uuid: string, name: string }): Promise<boolean> {
  if (typeof location === 'undefined')
    return false
  const url = connection
    ? `${location.origin}/?connection=${encodeURIComponent(connection.uuid)}`
    : `${location.origin}/`
  const title = connection ? `${connection.name} - QueryBird` : 'QueryBird'
  if (hasMenuBar() && nativeWindow.available) {
    await nativeWindow.open({
      name: connection ? `querybird-${connection.uuid}` : `querybird-${Date.now()}`,
      url,
      title,
      width: 1360,
      height: 860,
      minWidth: 960,
      minHeight: 600,
      titlebarHidden: true,
      webWindowMaterial: true,
      chromeControls: false,
      persistentStorage: true,
    })
    return true
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, '_blank', 'noopener')
    return true
  }
  return false
}

/** Returns the local MCP endpoint URL for copying into AI client configs. */
export function mcpEndpointUrl(): string {
  if (typeof location !== 'undefined' && location.origin && location.origin !== 'null')
    return `${location.origin}/api/desktop/mcp`
  return 'http://127.0.0.1/api/desktop/mcp'
}

/** Opens the dedicated native Settings window in Craft, falling back to the in-window modal in browsers. */
export function openSettings(fallback: () => void, pane?: string): void {
  if (hasMenuBar() && nativeWindow.available && typeof location !== 'undefined') {
    void openSettingsWindow({
      url: `${location.origin}/settings`,
      name: 'querybird-settings',
      title: 'QueryBird Settings',
      width: 880,
      height: 640,
      minWidth: 680,
      minHeight: 500,
      ...(pane ? { pane } : {}),
    }).catch(() => fallback())
    return
  }
  fallback()
}

/** Prewarms the native Settings window after startup so Cmd+, opens instantaneously. */
export function preloadNativeSettings(): void {
  if (!hasMenuBar() || !nativeWindow.available || typeof location === 'undefined')
    return
  void preloadSettingsWindow({
    url: `${location.origin}/settings`,
    name: 'querybird-settings',
    title: 'QueryBird Settings',
    width: 880,
    height: 640,
    minWidth: 680,
    minHeight: 500,
  }).catch(() => {})
}

/** Returns true when keyboard focus is inside a text input, editor, or editable element. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement))
    return false
  if (target.isContentEditable)
    return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/** Smooth pointer-drag resize handler for the right inspector drawer. */
export function startResizeInspector(
  event: PointerEvent,
  startWidth: number,
  onMove: (width: number) => void,
  onEnd: (width: number) => void,
): void {
  if (typeof window === 'undefined')
    return
  event.preventDefault()
  const startX = event.clientX
  let latest = startWidth
  const clamp = (value: number): number => Math.min(560, Math.max(240, Math.round(value)))
  const move = (e: PointerEvent): void => {
    latest = clamp(startWidth + (startX - e.clientX))
    onMove(latest)
  }
  const finish = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    onEnd(latest)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
}

/** Normalizes menu shortcut notation (e.g. `Shift+Mod+C` -> `cmd+shift+c`) for Craft's native NSMenu parser. */
export function formatNativeShortcut(shortcut?: string): string | undefined {
  if (!shortcut)
    return undefined
  const parts = shortcut.split('+').map(part => part.trim().toLowerCase()).filter(Boolean)
  let hasCmd = false
  let hasCtrl = false
  let hasAlt = false
  let hasShift = false
  let key = ''
  for (const part of parts) {
    if (part === 'mod' || part === 'cmd' || part === 'meta')
      hasCmd = true
    else if (part === 'ctrl' || part === 'control')
      hasCtrl = true
    else if (part === 'alt' || part === 'option')
      hasAlt = true
    else if (part === 'shift')
      hasShift = true
    else
      key = part
  }
  if (!key)
    return undefined
  const mods: string[] = []
  if (hasCmd)
    mods.push('cmd')
  if (hasCtrl)
    mods.push('ctrl')
  if (hasAlt)
    mods.push('alt')
  if (hasShift)
    mods.push('shift')
  return [...mods, key].join('+')
}

/** Shows a real OS context menu via Craft when available; returns false so web fallback renders in a browser. */
export function showNativeContextMenu(at: { x: number, y: number } | Element, entries: NativeMenuEntry[]): boolean {
  if (!hasMenuBar() || !contextMenu.available())
    return false
  let x = 0
  let y = 0
  if (typeof Element !== 'undefined' && at instanceof Element) {
    const rect = at.getBoundingClientRect()
    x = Math.round(rect.left)
    y = Math.round(rect.bottom + 4)
  }
  else {
    const point = at as { x: number, y: number }
    x = Math.round(point.x)
    y = Math.round(point.y)
  }
  const callbacks = new Map<string, () => void>()
  let nextId = 0
  const mapEntries = (list: NativeMenuEntry[]): ContextMenuItem[] => list.map((entry) => {
    if ('separator' in entry)
      return { separator: true }
    const id = `qb-ctx-${++nextId}`
    if (entry.run)
      callbacks.set(id, entry.run)
    const shortcut = formatNativeShortcut(entry.shortcut)
    return {
      id,
      title: entry.label,
      ...(shortcut ? { shortcut } : {}),
      ...(entry.disabled ? { disabled: true } : {}),
      ...(entry.checked ? { checked: true } : {}),
      ...(entry.children?.length ? { submenu: mapEntries(entry.children) } : {}),
    }
  })
  const items = mapEntries(entries)
  void contextMenu.pick({ items, x, y }).then((picked) => {
    if (picked)
      callbacks.get(picked)?.()
  }).catch(() => {})
  return true
}

const SYNC_CHANNEL = 'querybird'
let syncChannel: BroadcastChannel | null = null

function getSyncChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined')
    return null
  if (!syncChannel)
    syncChannel = new BroadcastChannel(SYNC_CHANNEL)
  return syncChannel
}

/** Notifies other open QueryBird windows to reload shared state from the local agent. */
export function broadcastSync(topic: WindowSyncTopic): void {
  try {
    getSyncChannel()?.postMessage({ topic })
  }
  catch { /* ignore */ }
}

/** Subscribes to state-change notifications from sibling QueryBird windows. */
export function subscribeSync(onTopic: (topic: WindowSyncTopic) => void): () => void {
  const channel = getSyncChannel()
  if (!channel)
    return () => {}
  const handler = (event: MessageEvent<{ topic?: WindowSyncTopic }>): void => {
    if (event.data?.topic)
      onTopic(event.data.topic)
  }
  channel.addEventListener('message', handler)
  return () => channel.removeEventListener('message', handler)
}

/** Sends a native desktop notification if a long-running query or job finished while the window was inactive. */
export function notifyIfAway(title: string, body: string, elapsedMs?: number): void {
  if (!hasMenuBar())
    return
  void notifications.notifyIfAway({ title, body, elapsedMs, minElapsedMs: 3000 }).catch(() => {})
}

/** Subtle native Force Touch / haptic feedback on macOS trackpads when supported. */
export function haptic(kind: 'selection' | 'success' | 'warning' | 'error' | 'impact'): void {
  if (!hasMenuBar() || !haptics.available)
    return
  if (kind === 'selection')
    void haptics.selection().catch(() => {})
  else if (kind === 'impact')
    void haptics.impact('light').catch(() => {})
  else
    void haptics.notification(kind).catch(() => {})
}

const MAX_DROPPED_SQL_BYTES = 2 * 1024 * 1024

/** Reads a dropped `.sql` file through Craft's native filesystem bridge. */
export async function readDroppedFileText(path: string): Promise<string | null> {
  if (!hasMenuBar())
    return null
  try {
    const info = await fs.stat(path)
    if (!info.isFile || info.size > MAX_DROPPED_SQL_BYTES)
      return null
    return await fs.readFile(path)
  }
  catch {
    return null
  }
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
  const { canceled, filePaths } = await showOpenDialog({ title: 'Choose a CSV or JSON file to import', filters: [{ name: 'CSV and JSON', extensions: ['csv', 'json', 'ndjson', 'jsonl'] }] })
  return canceled ? undefined : filePaths[0]
}

export async function pickPlaceFor(name: string, extension: string): Promise<string | undefined> {
  const { canceled, filePath } = await showSaveDialog({ title: 'Export', defaultPath: `${name}.${extension}`, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })
  if (canceled || !filePath)
    return
  return /\.[^\\/.]+$/.test(filePath) ? filePath : `${filePath}.${extension}`
}

export async function pickBackupPlace(name: string, engine: string): Promise<string | undefined> {
  const ext = engine === 'sqlite' ? 'sqlite' : 'sql'
  const stamp = new Date().toISOString().slice(0, 10)
  const cleanName = name.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-|-$/g, '') || 'database'
  const filters = engine === 'sqlite'
    ? [{ name: 'SQLite Backup', extensions: ['sqlite', 'db'] }, { name: 'SQL Dump', extensions: ['sql'] }]
    : [{ name: 'SQL Dump', extensions: ['sql'] }]
  const { canceled, filePath } = await showSaveDialog({
    title: 'Backup Database',
    defaultPath: `${cleanName}-${stamp}.${ext}`,
    filters,
  })
  if (canceled || !filePath)
    return
  return /\.[^\\/.]+$/.test(filePath) ? filePath : `${filePath}.${ext}`
}

export async function pickRestoreFile(engine: string): Promise<string | undefined> {
  const filters = engine === 'sqlite'
    ? [{ name: 'SQLite or SQL Backup', extensions: ['sqlite', 'sqlite3', 'db', 'sql'] }]
    : [{ name: 'SQL Dump', extensions: ['sql'] }]
  const { canceled, filePaths } = await showOpenDialog({ title: 'Choose a backup file to restore', filters })
  return canceled ? undefined : filePaths[0]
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

/** Copies text via Craft's native OS pasteboard when available, falling back to browser clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  if (hasMenuBar()) {
    try {
      await clipboard.writeText(text)
      return true
    }
    catch { /* fall back to Web API */ }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    }
    catch {
      return false
    }
  }
  return false
}

/** Reveals a file or folder in Finder (macOS), Explorer (Windows), or the Linux file manager. */
export async function revealInFinder(path: string): Promise<boolean> {
  if (!hasMenuBar() || !path)
    return false
  try {
    await shell.showInFinder(path)
    return true
  }
  catch {
    return false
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

export interface AppUpdateStatus {
  supported: boolean
  info?: { version: string, releaseDate?: string, releaseNotes?: string } | null
  error?: string
}

/** Checks for a newer packaged desktop release via Craft's native updater. */
export async function checkAppUpdates(): Promise<AppUpdateStatus> {
  if (!hasMenuBar())
    return { supported: false }
  try {
    await updater.checkForUpdates()
    const info = await updater.getUpdateInfo().catch(() => null)
    return { supported: true, info }
  }
  catch (error) {
    return { supported: true, info: null, error: (error as Error).message }
  }
}

/** Saves an SVG file with a native OS Save dialog in Craft, or falls back to a browser download. */
export async function saveSvgFile(filename: string, svgText: string): Promise<string | null> {
  if (hasMenuBar()) {
    const base = filename.replace(/\.svg$/i, '')
    const path = await pickPlaceFor(base, 'svg')
    if (!path)
      return null
    await fs.writeFile(path, svgText)
    return path
  }
  downloadSvgFile(filename, svgText)
  return filename
}

export type SafeRasterMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** Detects safe raster image MIME types from Base64 magic bytes. Explicitly excludes SVG to prevent script execution. */
export function detectImageMimeFromBase64(b64: string): SafeRasterMime | null {
  if (!b64 || b64.length < 8)
    return null
  try {
    const bin = atob(b64.slice(0, 24))
    const b = (i: number): number => bin.charCodeAt(i)
    if (bin.length >= 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47 && b(4) === 0x0D && b(5) === 0x0A && b(6) === 0x1A && b(7) === 0x0A)
      return 'image/png'
    if (bin.length >= 3 && b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF)
      return 'image/jpeg'
    if (bin.length >= 6 && bin.startsWith('GIF87a') || bin.startsWith('GIF89a'))
      return 'image/gif'
    if (bin.length >= 12 && bin.startsWith('RIFF') && bin.slice(8, 12) === 'WEBP')
      return 'image/webp'
  }
  catch { /* invalid base64 */ }
  return null
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++)
    out[i] = bin.charCodeAt(i)
  return out
}

export function createBinaryImageUrl(b64: string, mime: SafeRasterMime): string | null {
  try {
    const blob = new Blob([base64ToBytes(b64)], { type: mime })
    return URL.createObjectURL(blob)
  }
  catch {
    return null
  }
}

export function revokeObjectUrl(url: string | null | undefined): void {
  if (url)
    URL.revokeObjectURL(url)
}

export function saveBinaryFile(filename: string, b64: string, mime?: string | null): boolean {
  try {
    const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : 'bin'
    const fullName = /\.[a-z0-9]{2,5}$/i.test(filename) ? filename : `${filename}.${ext}`
    const blob = new Blob([base64ToBytes(b64)], { type: mime || 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fullName
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  }
  catch {
    return false
  }
}

/** Saves a plain-text or JSON file using a native Save dialog in Craft, or browser download fallback. */
export async function saveTextFile(filename: string, text: string, extension = 'json'): Promise<string | null> {
  if (hasMenuBar()) {
    const base = filename.replace(/\.[^.]+$/, '')
    const path = await pickPlaceFor(base, extension)
    if (!path)
      return null
    await fs.writeFile(path, text)
    return path
  }
  const blob = new Blob([text], { type: extension === 'json' ? 'application/json' : 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return filename
}

/** Invokes `cb` whenever the window loses focus or becomes hidden so unsaved SQL drafts flush immediately. */
export function onPageBackground(cb: () => void): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined')
    return () => {}
  const onVis = () => {
    if (document.visibilityState === 'hidden')
      cb()
  }
  const onBlur = () => cb()
  document.addEventListener('visibilitychange', onVis)
  window.addEventListener('blur', onBlur)
  return () => {
    document.removeEventListener('visibilitychange', onVis)
    window.removeEventListener('blur', onBlur)
  }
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
