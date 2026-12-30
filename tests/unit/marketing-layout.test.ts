import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { formatPlanPrice, PLANS } from '../../app/Billing/plans'
import { ENGINE_CARDS } from '../../resources/data/engines'
import { escapeHtml, highlightCli, highlightSql, highlightTs } from '../../resources/data/highlight'
import { EXPLORER_TABS, HERO_MODEL_LINES, HERO_WINDOW_CUES, HOME_FAQS, PILLARS, PRICING_CARDS, WORKFLOW_STEPS } from '../../resources/data/home'
import { homeCss } from '../../resources/data/home-css'
import { buildHomeStructuredData } from '../../resources/data/structuredData'

const root = resolve(import.meta.dir, '../..')

describe('Phase 6 marketing home page contracts (Section 13.5 & 16)', () => {
  const indexTemplate = readFileSync(resolve(root, 'resources/views/index.stx'), 'utf8')

  test('home page template contains zero client <script> tags', () => {
    const withoutServerScript = indexTemplate.replace(/<script\s+server>[\s\S]*?<\/script>/g, '')
    expect(withoutServerScript).not.toMatch(/<script\b/i)
  })

  test('zero em-dashes or separator en-dashes appear in visitor-facing copy', () => {
    const allCopy = JSON.stringify({
      HERO_WINDOW_CUES,
      HERO_MODEL_LINES,
      EXPLORER_TABS,
      WORKFLOW_STEPS,
      PILLARS,
      HOME_FAQS,
      ENGINE_CARDS,
      PRICING_CARDS,
    }) + indexTemplate
    expect(allCopy).not.toContain('\u2014')
    expect(allCopy).not.toContain('\u2013')
  })

  test('hero story cues are chronological and stay within 44/28 character budgets', () => {
    for (let i = 1; i < HERO_WINDOW_CUES.length; i++)
      expect(HERO_WINDOW_CUES[i]!.delayMs).toBeGreaterThanOrEqual(HERO_WINDOW_CUES[i - 1]!.delayMs)
    for (const cue of HERO_WINDOW_CUES)
      expect(cue.text.length).toBeLessThanOrEqual(44)
    for (const row of HERO_MODEL_LINES)
      expect(row.code.length).toBeLessThanOrEqual(28)
  })

  test('radio inputs and labels match for Explorer and Workflow steps', () => {
    expect(EXPLORER_TABS).toHaveLength(5)
    expect(WORKFLOW_STEPS).toHaveLength(6)
    expect(PILLARS).toHaveLength(8)
    for (const tab of EXPLORER_TABS)
      expect(homeCss).toContain(`#exp-${tab.id}:checked`)
    for (const step of WORKFLOW_STEPS)
      expect(homeCss).toContain(`#${step.id}:checked`)
  })

  test('reduced motion disables hero animations and hides Pause button', () => {
    expect(homeCss).toContain('@media (prefers-reduced-motion: reduce)')
    expect(homeCss).toContain('animation: none !important')
    expect(homeCss).toContain('.hero-pause-btn { display: none; }')
  })

  test('prices on home page and structured data match app/Billing/plans.ts', () => {
    expect(PRICING_CARDS.map(c => c.priceCents)).toEqual(PLANS.map(p => p.priceCents))
    expect(PRICING_CARDS.map(c => c.price)).toEqual(PLANS.map(p => formatPlanPrice(p.priceCents)))
    expect(ENGINE_CARDS).toHaveLength(8)
    const ld = buildHomeStructuredData()
    expect(ld).toHaveLength(2)
    expect((ld[1] as { mainEntity: unknown[] }).mainEntity).toHaveLength(HOME_FAQS.length)
  })

  test('server syntax highlighters escape HTML tags safely', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(highlightSql('SELECT \'<b>hi</b>\' FROM orders')).not.toContain('<b>')
    expect(highlightTs('const x = "<img onerror=1>"')).not.toContain('<img')
    expect(highlightCli('buddy db:open <evil>')).not.toContain('<evil>')
  })
})
