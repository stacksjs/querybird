import { STUDIO_THEME } from '@stacksjs/defaults/views/dashboard/composables/dashboard-themes'

/**
 * Cinema-bento stylesheet for querybird.org, scoped to `.home-bento` and `body.site`.
 * Pulls pane, surface, text, border and accent colors directly from STUDIO_THEME
 * so the website and the desktop app share one Stacks-blue palette.
 */
const rawHomeCss: string = `
body.site {
  margin: 0;
  font: 15px/1.55 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  --pane-gap: 6px;
  --pane-radius: 14px;
  --pane-inset: clamp(1.5rem, 4.2vw, 3.5rem);
  --row-h: clamp(660px, calc(100svh - 2 * var(--pane-gap)), 920px);
  --bento-canvas: #e6e9f1;
  --bento-pane: ${STUDIO_THEME.light.canvas};
  --bento-pane-2: ${STUDIO_THEME.light.surfaceMuted};
  --bento-ink: ${STUDIO_THEME.light.text};
  --bento-muted: ${STUDIO_THEME.light.muted};
  --bento-border: ${STUDIO_THEME.light.border};
  --bento-accent: ${STUDIO_THEME.light.accent};
  --bento-accent-fill: ${STUDIO_THEME.light.accentFill};
  --bento-btn-bg: ${STUDIO_THEME.light.accentFill};
  --bento-btn-fg: #ffffff;
  --bento-mono: 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  background: var(--bento-canvas);
  color: var(--bento-ink);
}

@media (prefers-color-scheme: dark) {
  html:not([data-theme="light"]) body.site {
    --bento-canvas: #0a0d12;
    --bento-pane: ${STUDIO_THEME.dark.canvas};
    --bento-pane-2: ${STUDIO_THEME.dark.surface};
    --bento-ink: ${STUDIO_THEME.dark.text};
    --bento-muted: ${STUDIO_THEME.dark.muted};
    --bento-border: ${STUDIO_THEME.dark.border};
    --bento-accent: ${STUDIO_THEME.dark.accent};
    --bento-accent-fill: ${STUDIO_THEME.dark.accentFill};
    --bento-btn-bg: ${STUDIO_THEME.dark.text};
    --bento-btn-fg: #0b0f1a;
  }
}

html[data-theme="dark"] body.site {
  --bento-canvas: #0a0d12;
  --bento-pane: ${STUDIO_THEME.dark.canvas};
  --bento-pane-2: ${STUDIO_THEME.dark.surface};
  --bento-ink: ${STUDIO_THEME.dark.text};
  --bento-muted: ${STUDIO_THEME.dark.muted};
  --bento-border: ${STUDIO_THEME.dark.border};
  --bento-accent: ${STUDIO_THEME.dark.accent};
  --bento-accent-fill: ${STUDIO_THEME.dark.accentFill};
  --bento-btn-bg: ${STUDIO_THEME.dark.text};
  --bento-btn-fg: #0b0f1a;
}

/* Skip link + Focus visibility (Lighthouse 100 a11y) */
.skip-link {
  position: fixed;
  top: -100px;
  left: 12px;
  z-index: 60;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--bento-btn-bg);
  color: var(--bento-btn-fg);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}
.skip-link:focus {
  top: 12px;
}
body.site :is(a, button, summary, label[for], input, select, textarea):focus-visible {
  outline: 2px solid var(--focus-ring, var(--bento-accent));
  outline-offset: 2px;
}
.hero-pause-input:focus-visible ~ .hero-desktop-card .hero-pause-btn {
  outline: 2px solid #ffffff;
  outline-offset: 2px;
}
#exp-browse:focus-visible ~ .tab-pills label[for="exp-browse"],
#exp-edit:focus-visible ~ .tab-pills label[for="exp-edit"],
#exp-query:focus-visible ~ .tab-pills label[for="exp-query"],
#exp-migrations:focus-visible ~ .tab-pills label[for="exp-migrations"],
#exp-servers:focus-visible ~ .tab-pills label[for="exp-servers"],
#step-open:focus-visible ~ .workflow-split label[for="step-open"],
#step-relation:focus-visible ~ .workflow-split label[for="step-relation"],
#step-model:focus-visible ~ .workflow-split label[for="step-model"],
#step-column:focus-visible ~ .workflow-split label[for="step-column"],
#step-migrate:focus-visible ~ .workflow-split label[for="step-migrate"],
#step-prod:focus-visible ~ .workflow-split label[for="step-prod"] {
  outline: 2px solid var(--focus-ring, var(--bento-accent));
  outline-offset: 2px;
}

/* Header */
.site-nav {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 1.25rem;
  height: 58px;
  padding: 0 clamp(1rem, 3vw, 2rem);
  background: color-mix(in srgb, var(--bento-pane) 86%, transparent);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--bento-border);
  transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
}
@media (min-width: 769px) {
  html[data-home-nav="ready"][data-home-nav-visible="false"] .site-nav:not(:focus-within) {
    transform: translateY(-110%);
  }
}
.site-nav a:not(.qb-cta-btn):not(.site-brand) {
  color: var(--bento-muted);
  text-decoration: none;
  font-size: 13.5px;
  font-weight: 500;
  transition: color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out), opacity var(--t-interactive, 150ms ease-in-out);
}
.site-nav a:not(.qb-cta-btn):not(.site-brand):hover,
.site-nav a:not(.qb-cta-btn):not(.site-brand)[aria-current="page"] { color: var(--bento-ink); }
.site-nav a:not(.qb-cta-btn):not(.site-brand):active { opacity: 0.78; }
.site-nav a.qb-cta-btn--main {
  color: var(--bento-btn-fg);
}
.site-nav a.qb-cta-btn--main:hover {
  color: var(--bento-btn-fg);
}
.site-mobile-menu {
  display: none;
  position: relative;
}
.site-mobile-menu > summary {
  list-style: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 2rem;
  padding: 0 0.75rem;
  border-radius: 999px;
  border: 1px solid var(--bento-border);
  background: var(--bento-pane-2);
  font-size: 12.5px;
  font-weight: 550;
  cursor: pointer;
  transition: color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out), border-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out);
}
.site-mobile-menu > summary:hover {
  border-color: color-mix(in srgb, var(--bento-accent) 48%, var(--bento-border));
  background: color-mix(in srgb, var(--bento-ink) 6%, var(--bento-pane-2));
  box-shadow: 0 6px 16px -12px rgba(0, 0, 0, 0.42);
}
.site-mobile-menu > summary::-webkit-details-marker { display: none; }
.site-mobile-drawer {
  position: fixed;
  top: 58px;
  left: 0;
  right: 0;
  display: grid;
  gap: 4px;
  padding: 12px 18px 16px;
  background: var(--bento-pane);
  border-bottom: 1px solid var(--bento-border);
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.22);
}
.site-mobile-drawer a {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 14px;
  transition: color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out);
}
.site-mobile-drawer a:hover {
  color: var(--bento-ink);
  background: var(--bento-pane-2);
}
.site-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--bento-ink);
  text-decoration: none;
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.02em;
  transition: opacity var(--t-interactive, 150ms ease-in-out);
}
a.site-brand:hover { opacity: 0.82; }
.site-nav-links {
  display: flex;
  align-items: center;
  gap: 1.25rem;
  margin-left: 0.75rem;
}
.site-nav-spacer { flex: 1; }

/* Cinema bento grid */
.home-bento {
  max-width: 120rem;
  margin-inline: auto;
  padding: var(--pane-gap);
  display: flex;
  flex-direction: column;
  gap: var(--pane-gap);
}
.bento-pane {
  position: relative;
  border-radius: var(--pane-radius);
  border: 1px solid var(--bento-border);
  background: var(--bento-pane);
  padding: var(--pane-inset);
  overflow: hidden;
  contain: layout style;
}
.home-bento > section:not(.home-hero) {
  content-visibility: auto;
  contain-intrinsic-size: auto 560px;
}

/* Band 1: 3-column Hero */
.home-hero {
  display: grid;
  grid-template-columns: minmax(305px, 370px) minmax(0, 2.15fr) minmax(275px, 1.08fr);
  gap: var(--pane-gap);
  min-height: var(--row-h);
  position: relative;
}
.hero-pause-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.hero-pitch {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: clamp(1.5rem, 2.6vw, 2.5rem);
}
.hero-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 5px 11px;
  border-radius: 999px;
  background: var(--bento-pane-2);
  border: 1px solid var(--bento-border);
  font-size: 12px;
  font-weight: 550;
  color: var(--bento-accent);
}
.hero-pitch-main {
  margin-top: auto;
  display: grid;
  gap: 1rem;
}
.hero-title {
  margin: 0;
  font-size: clamp(1.9rem, 2.4vw, 2.5rem);
  font-weight: 600;
  line-height: 1.12;
  letter-spacing: -0.03em;
}
.hero-lead {
  margin: 0;
  color: var(--bento-muted);
  font-size: 14.5px;
  line-height: 1.55;
}
.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.qb-cta-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 2.65rem;
  padding: 0 1.15rem;
  border-radius: 999px;
  font-size: 13.5px;
  font-weight: 550;
  text-decoration: none;
  border: 1px solid var(--bento-border);
  background: var(--bento-pane-2);
  color: var(--bento-ink);
  cursor: pointer;
  transition: color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out), border-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), filter var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out);
}
.qb-cta-btn:hover:not(:disabled, [aria-disabled="true"]) {
  border-color: color-mix(in srgb, var(--bento-accent) 48%, var(--bento-border));
  background: color-mix(in srgb, var(--bento-ink) 6%, var(--bento-pane-2));
  box-shadow: 0 8px 20px -14px rgba(0, 0, 0, 0.45);
}
.qb-cta-btn:active:not(:disabled, [aria-disabled="true"]) {
  box-shadow: 0 2px 6px -4px rgba(0, 0, 0, 0.42);
}
.qb-cta-btn--main {
  background: var(--bento-btn-bg);
  color: var(--bento-btn-fg);
  border-color: transparent;
}
.qb-cta-btn--main:hover:not(:disabled, [aria-disabled="true"]) {
  border-color: transparent;
  filter: brightness(1.06);
  background: color-mix(in srgb, var(--bento-btn-bg) 92%, var(--bento-btn-fg));
  box-shadow: 0 10px 24px -10px color-mix(in srgb, var(--bento-accent-fill) 58%, transparent);
}
.qb-cta-arrow {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 14%, transparent);
  transition: translate var(--t-interactive, 150ms ease-in-out);
}
body.site .text-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  width: fit-content;
  color: var(--bento-accent);
  font-weight: 550;
  text-decoration-line: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 4px;
  text-decoration-color: color-mix(in srgb, currentColor 40%, transparent);
  transition: color var(--t-interactive, 150ms ease-in-out), text-decoration-color var(--t-interactive, 150ms ease-in-out), opacity var(--t-interactive, 150ms ease-in-out);
}
body.site .text-link:hover {
  text-decoration-color: currentColor;
  opacity: 0.88;
}
body.site .text-link.text-link--muted {
  color: var(--bento-muted);
  text-decoration-color: transparent;
}
body.site .text-link.text-link--muted:hover {
  color: var(--bento-ink);
  text-decoration-color: currentColor;
  opacity: 1;
}
.site-input {
  box-sizing: border-box;
  width: 100%;
  height: 40px;
  padding: 0 13px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--bento-ink) 16%, var(--bento-border));
  background: var(--bento-pane-2);
  color: inherit;
  font: inherit;
  font-size: 13.5px;
  transition: border-color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out);
}
.site-input:hover { border-color: color-mix(in srgb, var(--bento-ink) 28%, var(--bento-border)); }
.site-input:focus:not(:focus-visible) {
  outline: none;
}
.site-input:focus {
  border-color: var(--bento-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--bento-accent) 22%, transparent);
}
.hero-snippet {
  margin: 0;
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--bento-pane-2);
  border: 1px solid var(--bento-border);
  font: 12.5px/1.4 var(--bento-mono);
}
.hero-platforms {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--bento-muted);
}

/* Continuous Stacks-blue split wallpaper with subtle wing watermark across hero panes 2 and 3 */
.hero-backdrop {
  background-color: #12275e;
  background-image:
    radial-gradient(ellipse 65% 42% at 78% 14%, rgba(126, 163, 255, 0.16), transparent 64%),
    radial-gradient(circle at 22% 18%, rgba(47, 95, 230, 0.72), transparent 58%),
    linear-gradient(148deg, #2f5fe6 0%, #12275e 52%, #0b0f1a 100%);
  color: #edf2ff;
  border-color: rgba(126, 163, 255, 0.24);
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: clamp(1.25rem, 2.2vw, 2rem);
}
.hero-backdrop::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: url('/images/querybird-watermark.svg') no-repeat 92% 108% / 340px 340px;
  opacity: 0.10;
}
.hero-backdrop--right {
  background-image:
    radial-gradient(circle at 0% 18%, rgba(47, 95, 230, 0.48), transparent 52%),
    linear-gradient(148deg, #173585 0%, #10204d 50%, #0b0f1a 100%);
}
.hero-model-card .demo-window {
  font-size: 11.5px;
}
.hero-pause-btn {
  --focus-ring: #ffffff;
  position: absolute;
  top: 14px;
  right: 14px;
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 550;
  background: rgba(11, 15, 26, 0.58);
  color: #e3e8f1;
  border: 1px solid rgba(255, 255, 255, 0.22);
  cursor: pointer;
  transition: background-color var(--t-interactive, 150ms ease-in-out), border-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out);
}
.hero-pause-btn:hover { background: rgba(11, 15, 26, 0.82); border-color: rgba(255, 255, 255, 0.48); box-shadow: 0 6px 16px -10px rgba(0, 0, 0, 0.55); }
.hero-pause-btn::after { content: 'Pause'; }
.hero-pause-input:checked ~ .hero-desktop-card .hero-pause-btn::after { content: 'Play'; }

/* Live window + Order.ts cards */
.demo-window {
  border-radius: 12px;
  background: #11151b;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  overflow: hidden;
  font-family: var(--bento-mono);
  font-size: 12.5px;
}
.demo-chrome {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 10px 14px;
  background: #171b22;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  font-family: inherit;
  font-size: 12px;
  color: #9aa4b3;
}
.demo-dot { width: 9px; height: 9px; border-radius: 999px; background: rgba(255, 255, 255, 0.22); }
.demo-body {
  padding: 14px 16px;
  display: grid;
  gap: 8px;
}
.demo-line {
  white-space: nowrap;
  overflow: hidden;
  color: #e3e8f1;
}
.demo-line--error { color: #fca5a5; }
.demo-line--ok { color: #6ee7b7; }
.demo-line--sql { color: #93c5fd; }
.demo-status {
  display: flex;
  justify-content: space-between;
  padding: 8px 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 11px;
  color: #9aa4b3;
}

.model-line {
  display: grid;
  grid-template-columns: 2ch minmax(0, 1fr);
  gap: 8px;
  padding: 1px 6px;
  border-radius: 5px;
  white-space: nowrap;
}
.model-ln { color: rgba(227, 232, 241, 0.35); text-align: right; }

/* Pure CSS clip-path + steps() animations (contrast never fades) */
@keyframes qb-reveal {
  from { clip-path: inset(0 100% 0 0); }
  to { clip-path: inset(0 0 0 0); }
}
@keyframes qb-glow-accent {
  from { background: transparent; }
  to { background: rgba(126, 163, 255, 0.22); }
}
@keyframes qb-glow-danger {
  from { background: transparent; }
  to { background: rgba(248, 113, 113, 0.22); }
}
@keyframes qb-glow-ok {
  from { background: transparent; }
  to { background: rgba(52, 211, 153, 0.2); }
}
.term-anim {
  clip-path: inset(0 100% 0 0);
  animation: qb-reveal var(--dur, 420ms) steps(var(--chars, 28), end) var(--delay, 0ms) both;
}
.model-glow--accent { animation: qb-glow-accent 260ms ease var(--delay, 0ms) both; }
.model-glow--danger { animation: qb-glow-danger 260ms ease var(--delay, 0ms) both; }
.model-glow--ok { animation: qb-glow-ok 260ms ease var(--delay, 0ms) both; }
.hero-pause-input:checked ~ .hero-desktop-card .term-anim,
.hero-pause-input:checked ~ .hero-model-card .model-glow {
  animation-play-state: paused;
}

/* Inline lead headings */
.inline-lead-group {
  max-width: 54rem;
  margin-bottom: 1.75rem;
  font-size: clamp(1.35rem, 2.2vw, 1.85rem);
  line-height: 1.28;
  letter-spacing: -0.02em;
}
.inline-lead-group h2 {
  display: inline;
  margin: 0;
  font: inherit;
  font-weight: 600;
}
.inline-lead-muted {
  display: inline;
  margin: 0;
  color: var(--bento-muted);
  font-weight: 450;
}

/* Zero-JS radio explorer tabs */
.tab-radio, .step-radio {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.tab-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 1.25rem;
}
.tab-pill {
  display: inline-flex;
  align-items: center;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--bento-border);
  background: var(--bento-pane-2);
  color: var(--bento-ink);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--t-interactive, 150ms ease-in-out), color var(--t-interactive, 150ms ease-in-out), border-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), filter var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out);
}
:is(a, button, label).tab-pill:hover {
  border-color: color-mix(in srgb, var(--bento-accent) 44%, var(--bento-border));
  background: color-mix(in srgb, var(--bento-ink) 6%, var(--bento-pane-2));
  box-shadow: 0 4px 12px -10px rgba(0, 0, 0, 0.42);
  filter: brightness(1.04);
}
.explorer-panel { display: none; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 1.5rem; align-items: start; }
#exp-browse:checked ~ .tab-pills label[for="exp-browse"],
#exp-edit:checked ~ .tab-pills label[for="exp-edit"],
#exp-query:checked ~ .tab-pills label[for="exp-query"],
#exp-migrations:checked ~ .tab-pills label[for="exp-migrations"],
#exp-servers:checked ~ .tab-pills label[for="exp-servers"] {
  background: var(--bento-ink);
  color: var(--bento-pane);
  border-color: transparent;
}
#exp-browse:checked ~ .explorer-panels [data-panel="browse"],
#exp-edit:checked ~ .explorer-panels [data-panel="edit"],
#exp-query:checked ~ .explorer-panels [data-panel="query"],
#exp-migrations:checked ~ .explorer-panels [data-panel="migrations"],
#exp-servers:checked ~ .explorer-panels [data-panel="servers"] {
  display: grid;
}

.code-card {
  border-radius: 12px;
  background: #11151b;
  color: #e3e8f1;
  border: 1px solid var(--bento-border);
  overflow: hidden;
}
.code-card-head {
  padding: 8px 14px;
  font-size: 12px;
  color: #9aa4b3;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.code-card pre {
  margin: 0;
  padding: 14px 16px;
  font: 12.5px/1.6 var(--bento-mono);
  overflow-x: auto;
}
.tok-kw { color: #93c5fd; font-weight: 600; }
.tok-str { color: #86efac; }
.tok-num { color: #fcd34d; }
.tok-fn { color: #c4b5fd; }
.tok-com { color: #94a3b8; }
.tok-cmd { color: #93c5fd; font-weight: 600; }
.tok-flag { color: #c4b5fd; }

/* Engines 4x2 grid */
.engines-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.engine-card {
  padding: 16px;
  border-radius: 12px;
  background: var(--bento-pane-2);
  border: 1px solid var(--bento-border);
  display: grid;
  gap: 6px;
  align-content: start;
  transition: border-color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out);
}
a.engine-card:hover {
  border-color: color-mix(in srgb, var(--bento-accent) 52%, var(--bento-border));
  background: color-mix(in srgb, var(--bento-ink) 4%, var(--bento-pane-2));
  box-shadow: 0 10px 24px -16px rgba(0, 0, 0, 0.36);
}
.engine-status {
  font-size: 11.5px;
  font-weight: 550;
  color: var(--bento-accent);
}

/* Band 4: 6-step workflow accordion + dot-grid stage */
.workflow-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--pane-gap);
}
.workflow-steps { display: grid; gap: 6px; }
.workflow-step-label {
  display: block;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--bento-border);
  background: var(--bento-pane-2);
  cursor: pointer;
  transition: border-color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out);
}
.workflow-step-label:hover {
  border-color: color-mix(in srgb, var(--bento-accent) 48%, var(--bento-border));
  background: color-mix(in srgb, var(--bento-ink) 5%, var(--bento-pane-2));
  box-shadow: 0 6px 16px -12px rgba(0, 0, 0, 0.34);
}
.workflow-step-cmd {
  display: none;
  margin-top: 6px;
  font: 12px/1.5 var(--bento-mono);
  color: var(--bento-accent);
}
.dot-stage {
  background-color: #11151b;
  background-image: radial-gradient(rgba(227, 232, 241, 0.14) 1px, transparent 1px);
  background-size: 18px 18px;
  color: #e3e8f1;
  display: flex;
  align-items: center;
  justify-content: center;
}
.stage-card { display: none; width: 100%; max-width: 34rem; }

#step-open:checked ~ .workflow-split label[for="step-open"] .workflow-step-cmd,
#step-relation:checked ~ .workflow-split label[for="step-relation"] .workflow-step-cmd,
#step-model:checked ~ .workflow-split label[for="step-model"] .workflow-step-cmd,
#step-column:checked ~ .workflow-split label[for="step-column"] .workflow-step-cmd,
#step-migrate:checked ~ .workflow-split label[for="step-migrate"] .workflow-step-cmd,
#step-prod:checked ~ .workflow-split label[for="step-prod"] .workflow-step-cmd {
  display: block;
}
#step-open:checked ~ .workflow-split [data-stage="step-open"],
#step-relation:checked ~ .workflow-split [data-stage="step-relation"],
#step-model:checked ~ .workflow-split [data-stage="step-model"],
#step-column:checked ~ .workflow-split [data-stage="step-column"],
#step-migrate:checked ~ .workflow-split [data-stage="step-migrate"],
#step-prod:checked ~ .workflow-split [data-stage="step-prod"] {
  display: block;
}

/* Band 5: Pair (Platforms + Price), Band 6: Pillars, Band 7: Close */
.pair-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.35fr);
  gap: var(--pane-gap);
}
.pricing-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.price-card {
  padding: 16px;
  border-radius: 12px;
  background: var(--bento-pane-2);
  border: 1px solid var(--bento-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.price-amount {
  font-size: 1.75rem;
  font-weight: 650;
  letter-spacing: -0.03em;
}
.pillars-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1.25rem;
}
.pillar-item { display: grid; gap: 6px; align-content: start; }
.pillar-icon {
  width: 20px;
  height: 20px;
  color: var(--bento-accent);
}
.faq-list { display: grid; gap: 8px; }
.faq-list details {
  border-radius: 10px;
  border: 1px solid var(--bento-border);
  background: var(--bento-pane-2);
  padding: 12px 14px;
  transition: border-color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out);
}
.faq-list details:has(> summary:hover) {
  border-color: color-mix(in srgb, var(--bento-accent) 40%, var(--bento-border));
  background: color-mix(in srgb, var(--bento-ink) 3%, var(--bento-pane-2));
}
.faq-list summary {
  font-weight: 550;
  cursor: pointer;
  transition: color var(--t-interactive, 150ms ease-in-out);
}
.faq-list summary:hover { color: var(--bento-accent); }
.faq-list p { margin: 8px 0 0; color: var(--bento-muted); font-size: 14px; }

.site-footer-wrap {
  max-width: 120rem;
  margin-inline: auto;
  padding: 0 var(--pane-gap) var(--pane-gap);
}
.site-footer {
  display: grid;
  gap: 1.5rem;
  font-size: 13px;
  color: var(--bento-muted);
}
.site-footer-grid {
  display: grid;
  grid-template-columns: 1.3fr repeat(4, minmax(0, 1fr));
  gap: 1.5rem;
}
.site-footer-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.site-footer-col strong {
  color: var(--bento-ink);
  font-size: 12.5px;
  margin-bottom: 2px;
}
.site-footer-col a {
  color: inherit;
  text-decoration: none;
  transition: color var(--t-interactive, 150ms ease-in-out), opacity var(--t-interactive, 150ms ease-in-out);
}
.site-footer-col a:hover { color: var(--bento-ink); }
.site-footer-col a:active { opacity: 0.78; }
.inner-table-wrap {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.form-status {
  margin: 0;
  font-size: 13px;
  min-height: 1.25rem;
}
.form-status[data-tone="ok"] { color: #059669; }
.form-status[data-tone="error"] { color: #dc2626; }
.form-status[data-tone="info"] { color: var(--bento-muted); }
.inner-card[data-recommended="true"] {
  border-color: var(--bento-accent);
  box-shadow: 0 0 0 1px var(--bento-accent);
}

/* Calmer inner page layout (projectshq.org rhythm) */
.inner-shell {
  max-width: 78rem;
  margin-inline: auto;
  padding: 76px var(--pane-gap) var(--pane-gap);
  display: flex;
  flex-direction: column;
  gap: var(--pane-gap);
}
.inner-breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--bento-muted);
  margin-bottom: 1rem;
}
.inner-breadcrumb a {
  color: inherit;
  text-decoration-line: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 4px;
  text-decoration-color: transparent;
  transition: color var(--t-interactive, 150ms ease-in-out), text-decoration-color var(--t-interactive, 150ms ease-in-out);
}
.inner-breadcrumb a:hover {
  color: var(--bento-ink);
  text-decoration-color: currentColor;
}
.inner-title {
  margin: 0 0 0.75rem;
  font-size: clamp(1.9rem, 3vw, 2.75rem);
  font-weight: 650;
  letter-spacing: -0.03em;
  line-height: 1.12;
}
.inner-summary {
  margin: 0;
  max-width: 46rem;
  font-size: 16px;
  color: var(--bento-muted);
  line-height: 1.55;
}
.inner-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.inner-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.inner-card {
  padding: 18px;
  border-radius: 12px;
  border: 1px solid var(--bento-border);
  background: var(--bento-pane-2);
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-decoration: none;
  color: inherit;
  transition: border-color var(--t-interactive, 150ms ease-in-out), background-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out);
}
a.inner-card:hover {
  border-color: color-mix(in srgb, var(--bento-accent) 52%, var(--bento-border));
  background: color-mix(in srgb, var(--bento-ink) 4%, var(--bento-pane-2));
  box-shadow: 0 10px 24px -16px rgba(0, 0, 0, 0.36);
}
.inner-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}
.inner-table th, .inner-table td {
  padding: 11px 12px;
  border-bottom: 1px solid var(--bento-border);
  text-align: left;
  vertical-align: top;
}
.inner-table th {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--bento-muted);
}
.sample-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  background: rgba(126, 163, 255, 0.16);
  color: #93c5fd;
}

@media (max-width: 1080px) {
  .home-hero, .workflow-split, .pair-grid, .explorer-panel, .inner-grid-2, .inner-grid-3 { grid-template-columns: 1fr; }
  .engines-grid, .pillars-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pricing-grid { grid-template-columns: 1fr; }
  .site-footer-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 768px) {
  .site-nav-links, .site-nav-account { display: none; }
  .site-mobile-menu { display: block; }
  .home-bento { padding-top: 64px; }
}
@media (max-width: 640px) {
  .engines-grid, .pillars-grid, .site-footer-grid { grid-template-columns: 1fr; }
}
@media (max-width: 480px) {
  .demo-window { font-size: clamp(10px, 2.7vw, 12.5px); }
}
/* Rex interaction motion: lifts, presses and arrow nudges only when motion is welcome. */
@media (prefers-reduced-motion: no-preference) {
  .qb-cta-btn:hover:not(:disabled, [aria-disabled="true"]) { translate: 0 -1px; }
  .qb-cta-btn:active:not(:disabled, [aria-disabled="true"]) { translate: 0 0; scale: 0.985; }
  .qb-cta-btn:hover:not(:disabled, [aria-disabled="true"]) .qb-cta-arrow { translate: 2px 0; }
  .hero-pause-btn:hover, :is(a, button, label).tab-pill:hover { translate: 0 -1px; }
  .hero-pause-btn:active, :is(a, button, label).tab-pill:active, .site-mobile-menu > summary:active { translate: 0 0; scale: 0.97; }
  a.engine-card:hover, a.inner-card:hover { translate: 0 -1px; }
  a.engine-card:active, a.inner-card:active, .workflow-step-label:active { translate: 0 0; scale: 0.99; }
}
@media (prefers-reduced-motion: reduce) {
  .term-anim, .model-glow {
    animation: none !important;
    clip-path: none !important;
  }
  .site-nav { transition: none !important; }
  .hero-pause-btn { display: none; }
}
`

export const homeCss: string = rawHomeCss
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s*\n\s*/g, ' ')
  .replace(/\s{2,}/g, ' ')
  .trim()
