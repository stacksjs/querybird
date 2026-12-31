import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { consumeDeepLink, enqueueLaunchTarget } from '../../app/QueryBird/deeplink'
import { exportTo } from '../../app/QueryBird/engines/export'
import { assertWriteAllowed } from '../../app/QueryBird/guard'
import { sanitizeSqlForHistory } from '../../app/QueryBird/history'
import { sqlToStacksCode } from '../../app/QueryBird/sql/to-stacks'
import { buildSshArgs } from '../../app/QueryBird/ssh'
import { discoverStacksProjects } from '../../app/QueryBird/stacks/discover'
import { resolveProjectModelIcons } from '../../app/QueryBird/stacks/icons'
import { classifyTable, isSensitiveColumnName, legalNextStates, MASKED_PLACEHOLDER, maskRowCells, normalizeModelIcon, parseModelSource, pluralizeSnake, readProjectModels } from '../../app/QueryBird/stacks/models'
import { inspectMigrations, parseQueryBirdUri, previewModelColumnAddition } from '../../app/QueryBird/stacks/project-ops'
import { databaseGroups } from '../../resources/functions/sidebar-groups'

describe('Stacks project integration core', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'qb-stacks-fixture-'))
  const fakeHome = join(fixtureRoot, 'home')
  const projectDir = join(fixtureRoot, 'shop')

  beforeAll(() => {
    mkdirSync(join(fakeHome, '.stacks'), { recursive: true })
    mkdirSync(join(projectDir, 'app/Models'), { recursive: true })
    mkdirSync(join(projectDir, 'database/migrations/snapshot'), { recursive: true })

    writeFileSync(join(fakeHome, '.stacks/projects.json'), JSON.stringify([
      { id: 'proj-shop', name: 'Shop', path: projectDir },
    ]))
    writeFileSync(join(projectDir, 'package.json'), JSON.stringify({
      name: 'shop',
      dependencies: { stacks: '^0.76.35' },
    }))
    writeFileSync(join(projectDir, '.env'), 'DB_CONNECTION=sqlite\nDB_DATABASE=database/shop.sqlite\n')
    writeFileSync(join(projectDir, 'database/shop.sqlite'), '')
    writeFileSync(join(projectDir, 'database/migrations/0001-create-orders-table.sql'), 'CREATE TABLE orders (id INTEGER PRIMARY KEY);')
    writeFileSync(join(projectDir, 'database/migrations/0002-create-order_items-table.sql'), 'CREATE TABLE order_items (id INTEGER PRIMARY KEY);')
    writeFileSync(join(projectDir, 'database/migrations/snapshot/model-snapshot.sqlite.json'), JSON.stringify({ tables: {} }))

    writeFileSync(join(projectDir, 'app/Models/Order.ts'), `
import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'Order',
  traits: {
    useUuid: true,
    useTimestamps: true,
    useSoftDeletes: true,
    useAudit: true,
  },
  belongsTo: ['Customer'],
  hasMany: ['OrderItem'],
  scopes: {
    paid: q => q.where('status', 'paid'),
    recent: q => q.orderBy('created_at', 'desc'),
  },
  states: {
    status: {
      initial: 'draft',
      transitions: {
        draft: ['paid', 'cancelled'],
        paid: ['shipped', 'refunded'],
        shipped: [],
      },
    },
  },
  attributes: {
    status: {
      required: true,
      validation: { rule: schema.enum(['draft', 'paid', 'shipped', 'refunded', 'cancelled']).required() },
    },
    totalCents: {
      required: true,
      validation: { rule: schema.number().required() },
    },
    paymentToken: {
      required: false,
      hidden: true,
      sensitive: true,
      encrypted: true,
    },
  },
})
`)

    writeFileSync(join(projectDir, 'app/Models/OrderItem.ts'), `
import { defineModel } from '@stacksjs/orm'
export default defineModel({
  name: 'OrderItem',
  belongsTo: ['Order'],
  attributes: {
    quantity: { required: true },
  },
})
`)
  })

  afterAll(() => {
    rmSync(fixtureRoot, { recursive: true, force: true })
  })

  test('discovers registered Stacks projects, capabilities, connections and models', () => {
    const projects = discoverStacksProjects({ homeDir: fakeHome })
    expect(projects).toHaveLength(1)
    const shop = projects[0]!
    expect(shop.name).toBe('Shop')
    expect(shop.stacksVersion).toBe('^0.76.35')
    expect(shop.modelCount).toBe(2)
    expect(shop.capabilities.hasSnapshot).toBe(true)
    expect(shop.capabilities.hasMigrations).toBe(true)
    expect(shop.connections.some(c => c.engine === 'sqlite' && c.filePath?.endsWith('shop.sqlite'))).toBe(true)
  })

  test('extracts pluralized table names, states, enums, relations, scopes and masked columns', () => {
    const models = readProjectModels(projectDir)
    const order = models.find(m => m.name === 'Order')!
    const item = models.find(m => m.name === 'OrderItem')!

    expect(order.table).toBe('orders')
    expect(item.table).toBe('order_items')
    expect(order.traits.softDeletes).toBe(true)
    expect(order.traits.auditable).toBe(true)
    expect(order.scopes).toEqual(['paid', 'recent'])
    expect(order.maskedColumns).toEqual(['payment_token'])
    expect(order.relationships.map(r => `${r.kind}:${r.target}->${r.targetTable}`)).toEqual([
      'belongsTo:Customer->customers',
      'hasMany:OrderItem->order_items',
    ])
    expect(legalNextStates(order, 'status', 'draft')).toEqual(['draft', 'paid', 'cancelled'])
    expect(legalNextStates(order, 'status', 'paid')).toEqual(['paid', 'shipped', 'refunded'])
    expect(classifyTable('orders')).toBe('app')
    expect(classifyTable('tags')).toBe('trait')
    expect(classifyTable('query_logs')).toBe('framework')
  })

  test('Rule 10: masks hidden/sensitive/encrypted cells until revealed while preserving NULL', () => {
    const columns = [
      { name: 'id', type: 'int', kind: 'number' as const },
      { name: 'payment_token', type: 'text', kind: 'text' as const },
    ]
    const rows = [
      ['1', 'tok_live_secret_123'],
      ['2', null],
    ]
    const masked = maskRowCells(columns, rows, new Set(['payment_token']))
    expect(masked.maskedIndexes).toEqual([1])
    expect(masked.rows).toEqual([
      ['1', MASKED_PLACEHOLDER],
      ['2', null],
    ])
    const revealed = maskRowCells(columns, rows, new Set(['payment_token']), new Set(['payment_token']))
    expect(revealed.maskedIndexes).toEqual([])
    expect(revealed.rows).toEqual(rows)
  })

  test('converts SQL queries to Stacks Model/db code and notes non-mappable queries', () => {
    const models = readProjectModels(projectDir)
    const simple = sqlToStacksCode(`SELECT id, status FROM orders WHERE status = 'paid' AND total_cents > 100 ORDER BY id DESC LIMIT 20`, models)
    expect(simple.exact).toBe(true)
    expect(simple.code).toContain('Order')
    expect(simple.code).toContain(`.where("status", "=", "paid")`)
    expect(simple.code).toContain(`.orderBy("id", "desc")`)
    expect(simple.code).toContain('.limit(20)')

    const cte = sqlToStacksCode('WITH totals AS (SELECT 1) SELECT * FROM totals', models)
    expect(cte.exact).toBe(false)
    expect(cte.code).toContain('db.rawQuery')
    expect(cte.note).toContain('CTEs')
  })

  test('validates SSH arguments strictly and blocks option injection', () => {
    const args = buildSshArgs({
      id: 'c1',
      host: 'db.example.com',
      port: 2222,
      user: 'deploy',
      auth: 'key',
      identityFile: '/Users/chris/.ssh/id_ed25519',
      jumpHost: 'bastion.example.com',
      hostKeyFingerprint: 'SHA256:abc',
      remoteHost: '127.0.0.1',
      remotePort: 5432,
    }, 45432)
    expect(args).toContain('StrictHostKeyChecking=yes')
    expect(args).toContain('-L')
    expect(args).toContain('127.0.0.1:45432:127.0.0.1:5432')
    expect(args).toContain('-J')
    expect(args).toContain('bastion.example.com')

    expect(() => buildSshArgs({
      id: 'c2',
      host: '-oProxyCommand=evil',
      port: 22,
      user: 'deploy',
      auth: 'agent',
      remoteHost: '127.0.0.1',
      remotePort: 5432,
    }, 45432)).toThrow(/not allowed/)
  })

  test('inspects filesystem migrations, parses querybird:// URIs, and previews model column edits', async () => {
    const migs = await inspectMigrations(projectDir, new Set(['0001-create-orders-table.sql', '0000-deleted.sql']))
    expect(migs.applied.map(m => m.file)).toEqual(['0001-create-orders-table.sql'])
    expect(migs.pending.map(m => m.file)).toEqual(['0002-create-order_items-table.sql'])
    expect(migs.attention.map(m => m.file)).toEqual(['0000-deleted.sql'])

    expect(parseQueryBirdUri('querybird://open?project=%2Ftmp%2Fshop&table=orders')).toEqual({
      project: '/tmp/shop',
      table: 'orders',
    })

    const preview = previewModelColumnAddition(join(projectDir, 'app/Models/Order.ts'), {
      name: 'tracking_code',
      type: 'TEXT',
      nullable: true,
    })
    expect(preview.modelSnippet).toContain('trackingCode')
    expect(preview.after).toContain('trackingCode')

    const parsed = parseModelSource(preview.after, { name: 'Order', file: 'app/Models/Order.ts', absoluteFile: join(projectDir, 'app/Models/Order.ts'), source: 'app' })
    expect(parsed.attributes.some(a => a.column === 'tracking_code')).toBe(true)

    // Security & edge-case checks
    expect(pluralizeSnake('Address')).toBe('addresses')
    expect(pluralizeSnake('Status')).toBe('statuses')
    expect(pluralizeSnake('OrderItem')).toBe('order_items')
    expect(() => previewModelColumnAddition(join(projectDir, 'app/Models/Order.ts'), { name: 'bad; DROP TABLE x', type: 'TEXT' })).toThrow(/letters, digits/)
    expect(() => previewModelColumnAddition(join(projectDir, 'app/Models/Order.ts'), { name: 'status', type: 'TEXT' })).toThrow(/already exists/)

    // SSH secret omits BatchMode=yes so SSH_ASKPASS works
    const pwArgs = buildSshArgs({
      id: 'c3', host: 'db.example.com', port: 22, user: 'deploy', auth: 'password', secret: 'pw', remoteHost: '127.0.0.1', remotePort: 5432,
    }, 45433)
    expect(pwArgs).not.toContain('BatchMode=yes')

    // Deep link queue enqueue/consume
    const queued = enqueueLaunchTarget({ url: 'querybird://open?project=%2Ftmp%2Fshop&table=orders' })
    expect(queued?.table).toBe('orders')
    expect(consumeDeepLink()?.project).toBe('/tmp/shop')
    expect(consumeDeepLink()).toBeNull()

    // Rule 10 masking in exports & SQL history redaction
    const csvPath = join(fixtureRoot, 'masked.csv')
    await exportTo([{
      columns: [
        { name: 'id', type: 'int', kind: 'number' },
        { name: 'payment_token', type: 'text', kind: 'text' },
      ],
      rows: [['1', 'tok_secret_live'], ['2', null]],
      affected: null,
    }], 'sqlite', { format: 'csv', path: csvPath, maskedColumns: ['payment_token'] })
    const csvText = await Bun.file(csvPath).text()
    expect(csvText).toContain('••••••••')
    expect(csvText).not.toContain('tok_secret_live')

    expect(sanitizeSqlForHistory(`UPDATE users SET password = 'hunter2', email = 'a@b.co' WHERE id = 1`))
      .toBe(`UPDATE users SET password = '••••••••', email = 'a@b.co' WHERE id = 1`)

    // Standalone credential columns are recognized for Rule 10 masking even without a Stacks model
    expect(isSensitiveColumnName('password_hash')).toBe(true)
    expect(isSensitiveColumnName('API_KEY')).toBe(true)
    expect(isSensitiveColumnName('payment_token')).toBe(true)
    expect(isSensitiveColumnName('email')).toBe(false)

    // Centralized write guard enforces readonly, confirm, and production confirmation
    expect(() => assertWriteAllowed({ access_mode: 'readonly', environment: 'local', name: 'Local' } as never, {}, 'test')).toThrow(/read-only/)
    expect(() => assertWriteAllowed({ access_mode: 'confirm', environment: 'local', name: 'Local' } as never, {}, 'test')).toThrow(/Confirm/)
    expect(() => assertWriteAllowed({ access_mode: 'full', environment: 'production', name: 'Prod DB' } as never, { confirmed: true }, 'test')).toThrow(/Type "Prod DB"/)
    expect(() => assertWriteAllowed({ access_mode: 'confirm', environment: 'production', name: 'Prod DB' } as never, { confirmProduction: 'Prod DB' }, 'test')).not.toThrow()
  })

  test('extracts Stacks model dashboard icons, resolves offline Iconify CSS, and applies them in sidebar groups', () => {
    expect(normalizeModelIcon('i-hugeicons-podcast')).toBe('i-hugeicons-podcast')
    expect(normalizeModelIcon('lucide:user-round')).toBe('i-lucide-user-round')
    expect(normalizeModelIcon('javascript:alert(1)')).toBeUndefined()

    const podcast = parseModelSource(`
      export default defineModel({
        name: 'Podcast',
        dashboard: { section: 'content', icon: 'i-hugeicons-podcast' },
        attributes: {
          title: { required: true },
          icon: { required: false },
        },
      })
    `, { name: 'Podcast', file: 'app/Models/Podcast.ts', absoluteFile: '/tmp/Podcast.ts', source: 'app' })

    const board = parseModelSource(`
      export default defineModel({
        name: 'Board',
        attributes: {
          icon: { required: false, default: 'star' },
        },
      })
    `, { name: 'Board', file: 'app/Models/Board.ts', absoluteFile: '/tmp/Board.ts', source: 'app' })

    const customMissingSet = parseModelSource(`
      export default defineModel({
        name: 'Payment',
        dashboard: { icon: 'nonexistent:credit-card' },
        attributes: { amount: { required: true } },
      })
    `, { name: 'Payment', file: 'app/Models/Payment.ts', absoluteFile: '/tmp/Payment.ts', source: 'app' })

    const unmappedMissingSet = parseModelSource(`
      export default defineModel({
        name: 'Widget',
        dashboard: { icon: 'nonexistent:qqq-unknown-glyph' },
        attributes: { label: { required: true } },
      })
    `, { name: 'Widget', file: 'app/Models/Widget.ts', absoluteFile: '/tmp/Widget.ts', source: 'app' })

    expect(podcast.icon).toBe('i-hugeicons-podcast')
    expect(podcast.dashboardSection).toBe('content')
    // An attribute named `icon: { ... }` must never be mistaken for the model's sidebar icon.
    expect(board.icon).toBeUndefined()
    expect(customMissingSet.icon).toBe('i-nonexistent-credit-card')

    const resolved = resolveProjectModelIcons([podcast, board, customMissingSet, unmappedMissingSet], process.cwd())
    expect(resolved.icons.podcasts).toBe('i-hugeicons-podcast')
    expect(resolved.iconCss).toContain('.i-hugeicons-podcast{')
    expect(resolved.iconCss).toContain('data:image/svg+xml,')
    // Cross-collection icon maps cleanly to its real Hugeicons glyph when the external set isn't installed.
    expect(resolved.icons.payments).toBe('i-hugeicons-credit-card')
    // Completely unknown glyphs safely fall back to the bundled table icon instead of a blank box.
    expect(resolved.icons.widgets).toBe('i-hugeicons-layout-table-01')

    const groups = databaseGroups({
      dialect: 'sqlite',
      schema: 'main',
      tables: [
        { schema: 'main', name: 'podcasts', kind: 'table', rows: 12, columns: [], primaryKey: ['id'], foreignKeys: [], indexes: [] },
        { schema: 'main', name: 'boards', kind: 'table', rows: 3, columns: [], primaryKey: ['id'], foreignKeys: [], indexes: [] },
      ],
    }, [], {
      isStacksProject: true,
      categories: { podcasts: 'app', boards: 'app' },
      icons: resolved.icons,
    })

    const appGroup = groups.find(g => g.id === 'stacks:app')!
    expect(appGroup.items.find(i => i.label === 'podcasts')?.icon).toBe('i-hugeicons-podcast')
    expect(appGroup.items.find(i => i.label === 'boards')?.icon).toBe('i-hugeicons-layout-table-01')
  })

  test('scans workspace roots for Stacks apps while ignoring worktrees and native build caches', () => {
    const scanHome = mkdtempSync(join(tmpdir(), 'qb-scan-home-'))
    try {
      const appDir = join(scanHome, 'Code/Apps/billing-app')
      const ignoredWorktree = join(scanHome, 'Code/Apps/billing-worktrees/branch-a')
      const ignoredNative = join(scanHome, 'Code/Apps/billing-app/storage/native/hq/abc123')
      mkdirSync(join(appDir, 'app/Models'), { recursive: true })
      mkdirSync(join(appDir, 'database/desktop'), { recursive: true })
      mkdirSync(join(ignoredWorktree, 'app/Models'), { recursive: true })
      mkdirSync(join(ignoredNative, 'app/Models'), { recursive: true })
      mkdirSync(join(scanHome, '.stacks/projects'), { recursive: true })

      writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'billing-app', dependencies: { stacks: '^0.76.43' } }))
      writeFileSync(join(appDir, '.env'), 'DB_CONNECTION=postgres\nDB_HOST=db.prod.example.com\nDB_DATABASE=billing\n')
      writeFileSync(join(appDir, 'database/desktop/local.sqlite'), '')
      writeFileSync(join(ignoredNative, 'package.json'), JSON.stringify({ name: 'abc123', dependencies: { stacks: '^0.76.43' } }))
      writeFileSync(join(scanHome, '.stacks/projects/abc123.json'), JSON.stringify({ name: 'abc123', path: ignoredNative }))

      const found = discoverStacksProjects({ homeDir: scanHome })
      expect(found.map(p => p.name)).toEqual(['billing-app'])
      const billing = found[0]!
      const pg = billing.connections.find(c => c.engine === 'postgres')
      const desktopSqlite = billing.connections.find(c => c.engine === 'sqlite' && c.filePath?.endsWith('local.sqlite'))
      expect(pg?.environment).toBe('production')
      expect(desktopSqlite?.environment).toBe('local')
    }
    finally {
      rmSync(scanHome, { recursive: true, force: true })
    }
  })
})
