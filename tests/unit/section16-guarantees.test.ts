import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { STUDIO_THEME } from '@stacksjs/defaults/views/dashboard/composables/dashboard-themes'
import { studioCss } from '../../app/QueryBird/studio'
import { homeCss } from '../../resources/data/home-css'
import { cellText } from '../../resources/functions/cell-format'

const root = resolve(import.meta.dir, '../..')

function walkStx(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir))
    return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory())
      walkStx(full, out)
    else if (entry.name.endsWith('.stx'))
      out.push(full)
  }
  return out
}

describe('Section 16 product guarantees', () => {
  test('family likeness: desktop studioCss and website homeCss pull colors directly from STUDIO_THEME', () => {
    for (const key of ['canvas', 'surface', 'surfaceMuted', 'text', 'muted', 'border', 'accent', 'accentFill'] as const) {
      expect(studioCss).toContain(STUDIO_THEME.light[key])
      expect(studioCss).toContain(STUDIO_THEME.dark[key])
    }
    expect(homeCss).toContain(STUDIO_THEME.light.canvas)
    expect(homeCss).toContain(STUDIO_THEME.light.accent)
    expect(homeCss).toContain(STUDIO_THEME.dark.canvas)
    expect(homeCss).toContain(STUDIO_THEME.dark.accent)
  })

  test('desktop components contain zero hardcoded hex colors and zero var/document/window calls in templates', () => {
    const desktopComponentDirs = ['shell', 'connect', 'table', 'query', 'structure', 'project', 'engines', 'assistant', 'server']
    const files = desktopComponentDirs.flatMap(sub => walkStx(join(root, 'resources/components', sub)))
    expect(files.length).toBeGreaterThan(10)

    for (const file of files) {
      const content = readFileSync(file, 'utf8')
      expect(content).not.toMatch(/#[0-9a-f]{3,8}\b/i)
      expect(content).not.toMatch(/\bvar\s+[a-z_$]/i)
      expect(content).not.toMatch(/\bdocument\./)
      expect(content).not.toMatch(/\bwindow\./)
      // Values from a database must never be injected via unescaped HTML interpolation
      expect(content).not.toContain('v-html')
      expect(content).not.toContain('innerHTML')
    }
  })

  test('untrusted HTML and script cell values stay exact plain text', () => {
    const xss = '<script>alert("xss")</script><img src=x onerror=alert(1)>'
    expect(cellText(xss)).toBe(xss)
    expect(cellText({ text: xss, length: xss.length, ref: 'r1' })).toBe(`${xss}…`)
  })

  test('no desktop template contains em-dashes or separator en-dashes', () => {
    const files = [
      ...walkStx(join(root, 'resources/desktop')),
      ...walkStx(join(root, 'resources/components')),
    ]
    for (const file of files) {
      const content = readFileSync(file, 'utf8')
      expect(content).not.toContain('\u2014')
      expect(content).not.toContain('\u2013')
    }
  })
})
