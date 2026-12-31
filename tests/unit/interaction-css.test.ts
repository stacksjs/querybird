import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import theme from '../../config/css'
import { homeCss } from '../../resources/data/home-css'
import { INTERACTION_CSS, INTERACTION_SHORTCUTS } from '../../resources/data/interaction-css'

/**
 * The interaction contract: how links and controls move between rest, hover,
 * press and focus. scripts/validate-interactions.ts measures the live pages
 * in Chrome; this pins the rules that make those measurements pass.
 */
const flat = (css: string) => css.replace(/\s+/g, ' ')
const home = flat(homeCss)
const downloadView = flat(readFileSync(new URL('../../resources/views/download.stx', import.meta.url), 'utf8'))
const pricingView = flat(readFileSync(new URL('../../resources/views/pricing.stx', import.meta.url), 'utf8'))
const desktopIndex = flat(readFileSync(new URL('../../resources/desktop/index.stx', import.meta.url), 'utf8'))
const settingsBody = flat(readFileSync(new URL('../../resources/components/shell/QbSettingsBody.stx', import.meta.url), 'utf8'))
const preflights = ((theme as { preflights?: { getCSS: () => string }[] }).preflights ?? []).map(entry => entry.getCSS())
const shortcuts = (theme as { shortcuts?: Record<string, string> }).shortcuts ?? {}
const ND = ':not(:disabled, [aria-disabled="true"])'

describe('the interaction baseline', () => {
  it('is registered in config/css.ts preflights right after selectPreflight', () => {
    expect(preflights.indexOf(INTERACTION_CSS)).toBe(1)
  })

  it('declares one 150ms ease-in-out token on html and eases paint, never layout', () => {
    const css = flat(INTERACTION_CSS)
    expect(css).toContain('html { --t-interactive: 150ms ease-in-out; }')
    expect(css).not.toContain(':root')
    expect(css).toContain('transition-duration: 150ms; transition-timing-function: ease-in-out;')
    expect(css).not.toMatch(/transition-property:[^;]*\b(width|height)\b/)
  })

  it('uses zero-specificity :where() rules and disables motion under reduced motion while keeping fades', () => {
    const css = flat(INTERACTION_CSS)
    expect(css).toContain(':where(')
    expect(css).toContain('translate: none !important;')
    expect(css).toContain('scale: none !important;')
    expect(css).toContain('filter: none !important;')
    expect(css).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(css).toContain('translate: 2px 0;')
    const reduce = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduce).toContain('transition-property: color, background-color, border-color, opacity, box-shadow, text-decoration-color;')
    expect(reduce).not.toContain('transition: none')
  })

  it('registers the link shortcuts in config/css.ts', () => {
    for (const name of Object.keys(INTERACTION_SHORTCUTS))
      expect(shortcuts[name]).toBe(INTERACTION_SHORTCUTS[name as keyof typeof INTERACTION_SHORTCUTS])
  })
})

describe('the marketing site buttons, links, cards and focus rings', () => {
  it('buttons ease on the token, secondary buttons fill and shadow, and disabled buttons stay still', () => {
    expect(home).toContain('.qb-cta-btn {')
    expect(home).toContain('var(--t-interactive, 150ms ease-in-out)')
    expect(home).toContain(`.qb-cta-btn:hover${ND}`)
    expect(home).toContain('background: color-mix(in srgb, var(--bento-ink) 6%, var(--bento-pane-2));')
    expect(home).toContain('box-shadow: 0 8px 20px -14px rgba(0, 0, 0, 0.45);')
    expect(home).toContain(`.qb-cta-btn--main:hover${ND}`)
    expect(home).toContain('filter: brightness(1.06);')
  })

  it('buttons, cards and arrows lift, press and nudge only when motion is welcome', () => {
    const motion = home.slice(home.indexOf('@media (prefers-reduced-motion: no-preference)'))
    expect(motion).toContain(`.qb-cta-btn:hover${ND} { translate: 0 -1px; }`)
    expect(motion).toContain(`.qb-cta-btn:active${ND} { translate: 0 0; scale: 0.985; }`)
    expect(motion).toContain(`.qb-cta-btn:hover${ND} .qb-cta-arrow { translate: 2px 0; }`)
    expect(motion).toContain('a.engine-card:hover, a.inner-card:hover { translate: 0 -1px; }')
  })

  it('brand fades quietly, footer and breadcrumb links ease, and FAQ rows warm on hover', () => {
    expect(home).toContain('a.site-brand:hover { opacity: 0.82; }')
    expect(home).toContain('.site-footer-col a:hover { color: var(--bento-ink); }')
    expect(home).toContain('.inner-breadcrumb a:hover { color: var(--bento-ink); text-decoration-color: currentColor; }')
    expect(home).toContain('.faq-list summary:hover { color: var(--bento-accent); }')
    expect(home).toContain('.faq-list details:has(> summary:hover)')
    expect(home).toContain('body.site .text-link:hover { text-decoration-color: currentColor; opacity: 0.88; }')
    expect(home).toContain('body.site .text-link.text-link--muted { color: var(--bento-muted); text-decoration-color: transparent; }')
    expect(home).toContain(':is(a, button, label).tab-pill:hover')
  })

  it('sets a white focus ring on the hero pause pill over the blue backdrop', () => {
    expect(home).toContain('.hero-pause-btn { --focus-ring: #ffffff;')
    expect(home).toContain('outline: 2px solid var(--focus-ring, var(--bento-accent));')
  })

  it('reduced motion stops animations and hides pause without stripping color fades', () => {
    const reduce = home.slice(home.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduce).toContain('animation: none !important;')
    expect(reduce).toContain('.hero-pause-btn { display: none; }')
    expect(reduce).not.toContain('.qb-cta-btn')
  })

  it('download release links and pricing checkout buttons use styled interactive classes', () => {
    expect(downloadView).toContain('href="{{ DOWNLOAD_CHECKSUMS_URL }}" class="text-link text-link--muted"')
    expect(downloadView).toContain('href="{{ DOWNLOAD_RELEASE_URL }}" class="text-link"')
    expect(pricingView).toContain('class="qb-cta-btn qb-cta-btn--main"')
  })
})

describe('the desktop workspace and settings transitions', () => {
  it('uses the shared token and keeps color fades under reduced motion', () => {
    expect(desktopIndex).toContain('var(--t-interactive, 150ms ease-in-out)')
    expect(desktopIndex).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(desktopIndex).not.toContain('transform: scale(')
    const desktopReduce = desktopIndex.slice(desktopIndex.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(desktopReduce).not.toContain('transition: none')

    expect(settingsBody).toContain('var(--t-interactive, 150ms ease-in-out)')
    expect(settingsBody).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(settingsBody).not.toContain('transition-all')
    expect(settingsBody).not.toContain('.qbs-shell * { transition: none !important; }')
  })
})
