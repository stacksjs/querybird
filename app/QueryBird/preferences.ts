import { Database } from 'bun:sqlite'
import { DatabaseSettingsStore, defineSettings, Settings } from '@stacksjs/settings'

let settingsDb: Database | null = null

/** Connects `@stacksjs/settings` to the desktop app's SQLite file so preferences survive restarts. */
export function initPreferencesStore(databasePath: string): void {
  closePreferencesStore()
  const database = new Database(databasePath)
  database.run('PRAGMA busy_timeout = 5000')
  settingsDb = database
  Settings.useStore(new DatabaseSettingsStore({ database }))
}

/** Releases the preferences SQLite handle cleanly when the desktop agent stops. */
export function closePreferencesStore(): void {
  if (!settingsDb)
    return
  try {
    settingsDb.close()
  }
  catch { /* ignore */ }
  settingsDb = null
}

/** What someone chose in Settings. Kept by the agent, because the page's own storage changes with its port. */
export const Preferences = defineSettings('querybird', {
  schema: {
    appearance: { type: 'string', default: 'system' },
    rowHeight: { type: 'number', default: 28 },
    editorSize: { type: 'number', default: 13 },
    completion: { type: 'boolean', default: true },
    queryLimit: { type: 'number', default: 1000 },
    prodRelockMinutes: { type: 'number', default: 15 },
    sidebarWidth: { type: 'number', default: 240 },
    inspectorWidth: { type: 'number', default: 300 },
    mcpEnabled: { type: 'boolean', default: false },
    aiProvider: { type: 'string', default: 'local' },
    aiModel: { type: 'string', default: '' },
    ollamaUrl: { type: 'string', default: 'http://127.0.0.1:11434' },
  },
})

export interface PreferenceValues {
  appearance: 'system' | 'light' | 'dark'
  rowHeight: number
  editorSize: number
  completion: boolean
  queryLimit: number
  prodRelockMinutes: number
  sidebarWidth: number
  inspectorWidth: number
  mcpEnabled: boolean
  aiProvider: 'local' | 'anthropic' | 'openai' | 'ollama'
  aiModel: string
  ollamaUrl: string
}

const within = (value: unknown, least: number, most: number, otherwise: number): number => Number.isFinite(Number(value)) ? Math.min(most, Math.max(least, Math.round(Number(value)))) : otherwise

/** Validates that an Ollama URL stays on loopback (prevents SSRF). */
export function normalizeOllamaUrl(raw: unknown): string {
  const text = typeof raw === 'string' && raw.trim() ? raw.trim() : 'http://127.0.0.1:11434'
  try {
    const parsed = new URL(text)
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase()))
      return `${parsed.protocol}//${parsed.host}`
  }
  catch { /* fall back */ }
  return 'http://127.0.0.1:11434'
}

/** Only what is known, and only values that make sense. */
export function cleanPreferences(given: Record<string, unknown>): Partial<PreferenceValues> {
  const clean: Partial<PreferenceValues> = {}
  if (['system', 'light', 'dark'].includes(String(given.appearance)))
    clean.appearance = given.appearance as PreferenceValues['appearance']
  if ('rowHeight' in given)
    clean.rowHeight = within(given.rowHeight, 24, 34, 28)
  if ('editorSize' in given)
    clean.editorSize = within(given.editorSize, 10, 24, 13)
  if ('completion' in given)
    clean.completion = given.completion === true
  if ('queryLimit' in given)
    clean.queryLimit = within(given.queryLimit, 0, 100_000, 1000)
  if ('prodRelockMinutes' in given)
    clean.prodRelockMinutes = within(given.prodRelockMinutes, 0, 120, 15)
  if ('sidebarWidth' in given)
    clean.sidebarWidth = within(given.sidebarWidth, 200, 400, 240)
  if ('inspectorWidth' in given)
    clean.inspectorWidth = within(given.inspectorWidth, 240, 560, 300)
  if ('mcpEnabled' in given)
    clean.mcpEnabled = given.mcpEnabled === true
  if (['local', 'anthropic', 'openai', 'ollama'].includes(String(given.aiProvider)))
    clean.aiProvider = given.aiProvider as PreferenceValues['aiProvider']
  if (typeof given.aiModel === 'string')
    clean.aiModel = given.aiModel.trim().slice(0, 120)
  if ('ollamaUrl' in given)
    clean.ollamaUrl = normalizeOllamaUrl(given.ollamaUrl)
  return clean
}

export async function readPreferences(): Promise<PreferenceValues> {
  return await Settings.all(Preferences) as unknown as PreferenceValues
}

export async function savePreferences(given: Record<string, unknown>): Promise<PreferenceValues> {
  return await Settings.set(Preferences, cleanPreferences(given)) as unknown as PreferenceValues
}
