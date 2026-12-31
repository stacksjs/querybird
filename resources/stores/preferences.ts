import type { PreferenceValues } from '../../app/QueryBird/preferences'
import { defineStore, memo, registerStoresClient, state } from '@stacksjs/stx'
import { agent } from '../functions/agent-client'
import { broadcastSync } from '../functions/desktop-bridge'

export const preferencesStore = defineStore('qb-preferences', () => {
  const values = state<PreferenceValues>({
    appearance: 'system',
    rowHeight: 28,
    editorSize: 13,
    completion: true,
    queryLimit: 1000,
    prodRelockMinutes: 15,
    sidebarWidth: 240,
    inspectorWidth: 300,
    mcpEnabled: false,
    aiProvider: 'local',
    aiModel: '',
    ollamaUrl: 'http://127.0.0.1:11434',
  })

  const appearance = memo(() => values().appearance)
  const rowHeight = memo(() => values().rowHeight)
  const editorSize = memo(() => values().editorSize)

  async function load(): Promise<void> {
    values.set((await agent.get<{ preferences: PreferenceValues }>('/preferences')).preferences)
  }

  /** Takes effect at once and is kept in the background. */
  function change(given: Partial<PreferenceValues>): void {
    const current = values()
    let modified = false
    for (const key of Object.keys(given) as (keyof PreferenceValues)[]) {
      if (current[key] !== given[key]) {
        modified = true
        break
      }
    }
    if (!modified)
      return
    values.set({ ...current, ...given })
    void agent.patch('/preferences', given).then(() => broadcastSync('preferences')).catch(() => {})
  }

  return { values, appearance, rowHeight, editorSize, load, change }
})

if (typeof window !== 'undefined')
  registerStoresClient({ preferencesStore })
