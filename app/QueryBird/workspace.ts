/** The values a tab and a history entry can take. */
export const TAB_KINDS = ['table', 'query', 'structure', 'diagram', 'key', 'item', 'migrations', 'processes'] as const
export type TabKind = typeof TAB_KINDS[number]

export const RUN_STATUSES = ['running', 'ok', 'failed', 'cancelled'] as const
export type RunStatus = typeof RUN_STATUSES[number]

/** Where a statement came from. The history shows what an assistant ran as clearly as what a person did. */
export const RUN_SOURCES = ['editor', 'grid', 'import', 'assistant', 'mcp', 'project'] as const
export type RunSource = typeof RUN_SOURCES[number]
