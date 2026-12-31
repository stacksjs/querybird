import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { formatPlanPrice, PLANS } from '../../app/Billing/plans'
import appConfig from '../../config/app'
import { CHANGELOG, DOWNLOAD_ARTIFACTS } from '../../resources/data/changelog'
import { competitorBySlug, COMPETITORS } from '../../resources/data/competitors'
import { ENGINE_CARDS, engineBySlug } from '../../resources/data/engines'
import { featureBySlug, FEATURES } from '../../resources/data/features'
import { escapeHtml, highlightCli, highlightSql, highlightTs } from '../../resources/data/highlight'
import { COMPARISON_LINKS, EXPLORER_TABS, HERO_MODEL_LINES, HERO_WINDOW_CUES, HOME_FAQS, PILLARS, PRICING_CARDS, WORKFLOW_STEPS } from '../../resources/data/home'
import { homeCss } from '../../resources/data/home-css'
import { buildHomeStructuredData } from '../../resources/data/structuredData'
import { USE_CASES, useCaseBySlug } from '../../resources/data/useCases'

const root = resolve(import.meta.dir, '../..')

function walkFiles(dir: string, ext: string, out: string[] = []): string[] {
  if (!existsSync(dir))
    return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory())
      walkFiles(full, ext, out)
    else if (entry.name.endsWith(ext))
      out.push(full)
  }
  return out
}

function routeExists(href: string): boolean {
  if (href === '/')
    return existsSync(join(root, 'resources/views/index.stx'))
  const clean = href.replace(/^\//, '').replace(/#.*$/, '')
  if (!clean)
    return true
  if (existsSync(join(root, 'resources/views', `${clean}.stx`)))
    return true
  if (existsSync(join(root, 'resources/views', clean, 'index.stx')))
    return true
  const [section, slug] = clean.split('/')
  if (section === 'features' && slug)
    return Boolean(featureBySlug(slug)) && existsSync(join(root, 'resources/views/features/[feature].stx'))
  if (section === 'engines' && slug)
    return Boolean(engineBySlug(slug)) && existsSync(join(root, 'resources/views/engines/[engine].stx'))
  if (section === 'use-cases' && slug)
    return Boolean(useCaseBySlug(slug)) && existsSync(join(root, 'resources/views/use-cases/[useCase].stx'))
  if (section === 'compare' && slug)
    return Boolean(competitorBySlug(slug)) && existsSync(join(root, 'resources/views/compare/[competitor].stx'))
  return false
}

describe('Phase 6 marketing site contracts (Section 13.5 & 16)', () => {
  const indexTemplate = readFileSync(resolve(root, 'resources/views/index.stx'), 'utf8')
  const viewFiles = walkFiles(resolve(root, 'resources/views'), '.stx')
  const siteComponents = walkFiles(resolve(root, 'resources/components/site'), '.stx')

  test('home page template contains zero client <script> tags', () => {
    const withoutServerScript = indexTemplate.replace(/<script\s+server>[\s\S]*?<\/script>/g, '')
    expect(withoutServerScript).not.toMatch(/<script\b/i)
  })

  test('zero em-dashes or separator en-dashes appear anywhere in site data or templates', () => {
    const allCopy = JSON.stringify({
      HERO_WINDOW_CUES,
      HERO_MODEL_LINES,
      EXPLORER_TABS,
      WORKFLOW_STEPS,
      PILLARS,
      HOME_FAQS,
      ENGINE_CARDS,
      PRICING_CARDS,
      FEATURES,
      USE_CASES,
      COMPETITORS,
      CHANGELOG,
      DOWNLOAD_ARTIFACTS,
    }) + [...viewFiles, ...siteComponents].map(f => readFileSync(f, 'utf8')).join('\n')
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

  test('prices on site match app/Billing/plans.ts and structured data matches FAQs', () => {
    expect(PRICING_CARDS.map(c => c.priceCents)).toEqual(PLANS.map(p => p.priceCents))
    expect(PRICING_CARDS.map(c => c.price)).toEqual(PLANS.map(p => formatPlanPrice(p.priceCents)))
    expect(ENGINE_CARDS).toHaveLength(8)
    const ld = buildHomeStructuredData()
    expect(ld).toHaveLength(2)
    expect((ld[1] as { mainEntity: unknown[] }).mainEntity).toHaveLength(HOME_FAQS.length)
  })

  test('every competitor comparison puts Choose them if first and cites sources with checked dates', () => {
    expect(COMPETITORS).toHaveLength(4)
    for (const comp of COMPETITORS) {
      expect(comp.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(comp.chooseThemIf.length).toBeGreaterThan(0)
      expect(comp.chooseQueryBirdIf.length).toBeGreaterThan(0)
      for (const row of comp.rows)
        expect(row.source.length).toBeGreaterThan(5)
    }
    const compareView = readFileSync(resolve(root, 'resources/views/compare/[competitor].stx'), 'utf8')
    expect(compareView.indexOf('chooseThemIf')).toBeLessThan(compareView.indexOf('chooseQueryBirdIf'))
  })

  test('every internal link across site templates and comparison lists resolves to a real route', () => {
    const hrefs = new Set<string>(COMPARISON_LINKS.map(l => l.href))
    for (const file of [...viewFiles, ...siteComponents]) {
      const content = readFileSync(file, 'utf8')
      for (const m of content.matchAll(/href="(\/[^"{}]*)"/g))
        hrefs.add(m[1]!)
    }
    for (const href of hrefs) {
      if (href.startsWith('/images/') || href === '/site.webmanifest' || href === '/favicon.ico' || href === '/apple-touch-icon.png')
        expect(existsSync(join(root, 'public', href))).toBe(true)
      else
        expect(routeExists(href)).toBe(true)
    }
  })

  test('brand logo SVG and OG share image exist and contain Stacks blue', () => {
    const logo = readFileSync(resolve(root, 'public/images/logo-querybird.svg'), 'utf8')
    const og = readFileSync(resolve(root, 'public/images/og-querybird.svg'), 'utf8')
    expect(logo).toContain('#1747C9')
    expect(logo).toContain('<svg')
    expect(og).toContain('QueryBird')
    expect(og).toContain('<svg')
    expect(existsSync(resolve(root, 'public/images/og-querybird.png'))).toBe(true)
    expect(existsSync(resolve(root, 'resources/brand/app-icon.png'))).toBe(true)
    expect(existsSync(resolve(root, 'resources/assets/images/app-icon.png'))).toBe(true)
    expect(readFileSync(resolve(root, 'resources/assets/images/app-icon.png')).equals(readFileSync(resolve(root, 'resources/brand/app-icon.png')))).toBe(true)
    expect(existsSync(resolve(root, 'public/apple-touch-icon.png'))).toBe(true)
    expect(existsSync(resolve(root, 'public/favicon.ico'))).toBe(true)

    // Web manifest & SEO sitemap completeness
    const manifest = JSON.parse(readFileSync(resolve(root, 'public/site.webmanifest'), 'utf8')) as { name: string }
    expect(manifest.name).toBe('QueryBird')
    expect(appConfig.description.length).toBeGreaterThan(10)
    expect(appConfig.seo?.sitemap?.include?.length).toBe(FEATURES.length + ENGINE_CARDS.length + USE_CASES.length + COMPETITORS.length)

    // Focus-visible accessibility & Lifetime offer in JSON-LD
    expect(homeCss).toContain(':focus-visible')
    expect(homeCss).toContain('.inner-table-wrap')
    const ld = buildHomeStructuredData()
    expect((ld[0] as { offers: unknown[] }).offers).toHaveLength(3)
  })

  test('server syntax highlighters escape HTML tags safely', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(highlightSql('SELECT \'<b>hi</b>\' FROM orders')).not.toContain('<b>')
    expect(highlightTs('const x = "<img onerror=1>"')).not.toContain('<img')
    expect(highlightCli('buddy db:open <evil>')).not.toContain('<evil>')
  })
})
