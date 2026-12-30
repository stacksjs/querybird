import { STUDIO_THEME } from '@stacksjs/defaults/views/dashboard/composables/dashboard-themes'

export const STUDIO_LIGHT = STUDIO_THEME.light

/**
 * QueryBird's colours are the Stacks admin panel's: read from its Studio theme,
 * so the two apps cannot drift apart. Components use the `--qb-*` names, never
 * a hex value of their own.
 */
const roles = {
  'window': 'window',
  'canvas': 'canvas',
  'surface': 'surface',
  'surface-muted': 'surfaceMuted',
  'text': 'text',
  'muted': 'muted',
  'border': 'border',
  'accent': 'accent',
  'accent-fill': 'accentFill',
  'accent-text': 'accentText',
} as const

function palette(side: 'light' | 'dark'): string {
  return Object.entries(roles).map(([name, key]) => `--qb-${name}:${STUDIO_THEME[side][key]};`).join('')
}

/** The same roles under the names the stx components draw from. */
const library = `
  --stx-accent: var(--qb-accent);
  --stx-page: var(--qb-canvas); --stx-content: var(--qb-canvas); --stx-panel: var(--qb-canvas);
  --stx-surface: var(--qb-surface-muted); --stx-surface-raised: var(--qb-surface); --stx-field: var(--qb-surface);
  --stx-line: var(--qb-border); --stx-fg: var(--qb-text); --stx-fg-strong: var(--qb-text);
  --stx-fg-soft: var(--qb-muted); --stx-fg-muted: var(--qb-muted); --stx-fg-subtle: var(--qb-muted);`

export const studioCss: string = `
html[data-qb] { color-scheme: light; --qb-radius: ${STUDIO_THEME.radius}px; ${palette('light')}
  --qb-ok: #18794b; --qb-warn: #8a5a00; --qb-danger: #b3263a;
  --qb-badge-teal: #0e7c7b; --qb-badge-green: #1e7d4f; --qb-badge-amber: #b4690e; --qb-badge-coral: #c44536; --qb-badge-purple: #6b46c1; --qb-badge-slate: #4b5563; }
html[data-qb].dark { color-scheme: dark; ${palette('dark')}
  --qb-ok: #58c48d; --qb-warn: #e3b341; --qb-danger: #f08592;
  --qb-badge-teal: #189998; --qb-badge-green: #2c9661; --qb-badge-amber: #c97d1d; --qb-badge-coral: #d4594a; --qb-badge-purple: #805ad5; --qb-badge-slate: #64748b; }
html[data-qb][data-qb], html[data-qb].dark .dark { ${library} }
html[data-qb] {
  --qb-hover: color-mix(in srgb, var(--qb-text) 6.5%, transparent);
  --qb-glass: light-dark(rgb(255 255 255 / .88), rgb(255 255 255 / .13));
  --qb-glass-shadow: 0 0 0 .5px light-dark(rgb(0 0 0 / .09), rgb(255 255 255 / .16)), 0 1px 5px light-dark(rgb(0 0 0 / .08), rgb(0 0 0 / .25)), inset 0 1px 1px light-dark(#fff, rgb(255 255 255 / .18));
  --qb-wash: linear-gradient(165deg, color-mix(in srgb, var(--qb-accent) 9%, var(--qb-window)), var(--qb-window) 46%);
  --qb-mono: ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace;
}
`
