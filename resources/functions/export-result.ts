import type { ExportFormat } from '../../app/QueryBird/engines/protocol'
import type { MenuEntry } from '../stores/shell'
import { shellStore } from '../stores/shell'
import { workspaceStore } from '../stores/workspace'
import { agent } from './agent-client'
import { sizeOf } from './cell-format'
import { haptic, notifyIfAway, pickPlaceFor, revealInFinder } from './desktop-bridge'
import { fileName, plural } from './places'

/** What to export: a table with its filters and sorting, or one query. */
export type ExportSource = { page: object } | { sql: string }

const FORMATS: [ExportFormat, string][] = [['csv', 'CSV…'], ['json', 'JSON…'], ['sql', 'SQL Inserts…']]

/** The export menu. Every matching row is written, not only the ones on screen. */
export function exportMenu(name: string, source: ExportSource): void {
  const from = shellStore.exportFrom.current
  const entries: MenuEntry[] = FORMATS.filter(([format]) => format !== 'sql' || 'page' in source).map(([format, label]) => ({ label, run: () => void exportTo(name, format, source) }))
  shellStore.menu(from ?? { x: innerWidth - 200, y: 48 }, entries)
}

async function exportTo(name: string, format: ExportFormat, source: ExportSource): Promise<void> {
  const path = await pickPlaceFor(name.replace(/[\\/:*?"<>|]/g, '-'), format)
  if (!path)
    return
  shellStore.say('Exporting…')
  const started = performance.now()
  try {
    const { rows, bytes } = await agent.post<{ rows: number, bytes: number }>(`/connections/${workspaceStore.connection()!.uuid}/export`, { ...source, format, path })
    const durationMs = Math.round(performance.now() - started)
    const summary = `Wrote ${plural(rows, 'row')} to ${fileName(path)}, ${sizeOf(bytes)}.`
    haptic('success')
    notifyIfAway('Export finished', summary, durationMs)
    shellStore.say(summary)
    void revealInFinder(path)
  }
  catch (error) {
    haptic('error')
    shellStore.say(`The export did not finish. ${(error as Error).message}`)
  }
}
