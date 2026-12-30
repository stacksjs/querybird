import { defineSettings, Settings } from '@stacksjs/settings'

/** What someone chose in Settings. Kept by the agent, because the page's own storage changes with its port. */
export const Preferences = defineSettings('querybird', {
  schema: {
    appearance: { type: 'string', default: 'system' },
    rowHeight: { type: 'number', default: 28 },
    editorSize: { type: 'number', default: 13 },
    completion: { type: 'boolean', default: true },
    queryLimit: { type: 'number', default: 1000 },
    sidebarWidth: { type: 'number', default: 240 },
  },
})

export interface PreferenceValues { appearance: 'system' | 'light' | 'dark', rowHeight: number, editorSize: number, completion: boolean, queryLimit: number, sidebarWidth: number }

const within = (value: unknown, least: number, most: number, otherwise: number): number => Number.isFinite(Number(value)) ? Math.min(most, Math.max(least, Math.round(Number(value)))) : otherwise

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
  if ('sidebarWidth' in given)
    clean.sidebarWidth = within(given.sidebarWidth, 200, 400, 240)
  return clean
}

export async function readPreferences(): Promise<PreferenceValues> {
  return await Settings.all(Preferences) as unknown as PreferenceValues
}

export async function savePreferences(given: Record<string, unknown>): Promise<PreferenceValues> {
  await Settings.set(Preferences, cleanPreferences(given))
  return readPreferences()
}
