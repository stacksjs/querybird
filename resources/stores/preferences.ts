import type { PreferenceValues } from '../../app/QueryBird/preferences'
import { defineStore, registerStoresClient, state } from '@stacksjs/stx'
import { agent } from '../functions/agent-client'

export const preferencesStore = defineStore('qb-preferences', () => {
  const values = state<PreferenceValues>({
    appearance: 'system',
    rowHeight: 28,
    editorSize: 13,
    completion: true,
    queryLimit: 1000,
    sidebarWidth: 240,
    mcpEnabled: false,
    aiProvider: 'local',
    aiModel: '',
    ollamaUrl: 'http://127.0.0.1:11434',
  })

  async function load(): Promise<void> {
    values.set((await agent.get<{ preferences: PreferenceValues }>('/preferences')).preferences)
  }

  /** Takes effect at once and is kept in the background. */
  function change(given: Partial<PreferenceValues>): void {
    values.set({ ...values(), ...given })
    void agent.patch('/preferences', given).catch(() => {})
  }

  return { values, load, change }
})

if (typeof window !== 'undefined')
  registerStoresClient({ preferencesStore })
