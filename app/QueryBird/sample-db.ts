import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Default path for QueryBird's bundled sample SQLite storefront database. */
export function defaultSampleDatabasePath(baseDir = join(homedir(), '.querybird', 'samples')): string {
  return join(baseDir, 'sample-storefront.sqlite')
}

export const SAMPLE_QUERIES = [
  {
    title: 'Revenue by order status',
    body: 'SELECT status, COUNT(*) AS orders, SUM(total_cents) / 100.0 AS revenue_usd\nFROM orders\nWHERE deleted_at IS NULL\nGROUP BY status\nORDER BY revenue_usd DESC;',
  },
  {
    title: 'Top customers by spend',
    body: 'SELECT c.name, c.email, c.plan, COUNT(o.id) AS orders, SUM(o.total_cents) / 100.0 AS total_usd\nFROM customers c\nJOIN orders o ON o.customer_id = c.id\nWHERE o.deleted_at IS NULL\nGROUP BY c.id\nORDER BY total_usd DESC\nLIMIT 10;',
  },
  {
    title: 'Low-stock products',
    body: 'SELECT sku, name, category, stock, price_cents / 100.0 AS price_usd\nFROM products\nWHERE active = 1 AND stock < 20\nORDER BY stock ASC;',
  },
] as const

/**
 * Creates (if missing) a rich local SQLite storefront database with foreign keys,
 * indexes, JSON metadata, soft-deleted rows, and realistic relational data.
 */
export function ensureSampleDatabase(filePath = defaultSampleDatabasePath()): string {
  if (existsSync(filePath))
    return filePath
  mkdirSync(dirname(filePath), { recursive: true })
  const db = new Database(filePath)
  try {
    db.run('PRAGMA foreign_keys = ON;')
    db.run('PRAGMA journal_mode = WAL;')
    db.run(`
      CREATE TABLE customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'free',
        company TEXT,
        metadata TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        price_cents INTEGER NOT NULL,
        stock INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE TABLE orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        total_cents INTEGER NOT NULL,
        notes TEXT,
        metadata TEXT,
        created_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE TABLE order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        quantity INTEGER NOT NULL,
        unit_price_cents INTEGER NOT NULL
      );
      CREATE INDEX idx_orders_customer_id ON orders (customer_id);
      CREATE INDEX idx_orders_status ON orders (status);
      CREATE INDEX idx_order_items_order_id ON order_items (order_id);
      CREATE INDEX idx_products_category ON products (category);
    `)

    const insertCustomer = db.prepare('INSERT INTO customers (email, name, plan, company, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    const customers: Array<[string, string, string, string | null, string, string]> = [
      ['ada@lovelace.dev', 'Ada Lovelace', 'pro', 'Analytical Engines', '{"region":"eu-west","newsletter":true}', '2026-09-02 10:15:00'],
      ['grace@hopper.io', 'Grace Hopper', 'lifetime', 'Compiler Labs', '{"region":"us-east","vip":true}', '2026-09-11 14:22:00'],
      ['linus@kernel.example', 'Linus Torvalds', 'pro', 'Kernel Works', '{"region":"us-west","newsletter":false}', '2026-10-01 08:05:00'],
      ['margaret@apollo.space', 'Margaret Hamilton', 'lifetime', 'Flight Systems', '{"region":"us-east","vip":true}', '2026-10-14 16:40:00'],
      ['alan@bletchley.org', 'Alan Turing', 'free', 'Enigma Research', '{"region":"eu-west"}', '2026-10-20 09:30:00'],
      ['katherine@orbital.nasa', 'Katherine Johnson', 'pro', 'Orbital Dynamics', '{"region":"us-east","vip":true}', '2026-11-03 11:12:00'],
      ['ken@bell.example', 'Ken Thompson', 'free', null, '{"region":"us-east"}', '2026-11-18 17:45:00'],
      ['barbara@mit.example', 'Barbara Liskov', 'pro', 'Distributed Systems', '{"region":"us-east"}', '2026-12-01 13:00:00'],
    ]
    for (const c of customers)
      insertCustomer.run(...c)

    const insertProduct = db.prepare('INSERT INTO products (sku, name, category, price_cents, stock, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const products: Array<[string, string, string, number, number, number, string]> = [
      ['QB-PRO', 'QueryBird Pro License', 'Software', 3900, 999, 1, '2026-09-01 00:00:00'],
      ['QB-LIFE', 'QueryBird Lifetime License', 'Software', 14900, 999, 1, '2026-09-01 00:00:00'],
      ['KB-MECH', 'Low-Profile Mechanical Keyboard', 'Hardware', 18900, 14, 1, '2026-09-15 09:00:00'],
      ['USB-DOCK', 'Thunderbolt 4 Studio Dock', 'Hardware', 24900, 7, 1, '2026-10-01 09:00:00'],
      ['MUG-CER', 'Stacks Ceramic Mug', 'Merch', 2400, 42, 1, '2026-10-10 09:00:00'],
      ['BOOK-SQL', 'Practical SQL Indexing Handbook', 'Books', 4500, 18, 1, '2026-11-01 09:00:00'],
      ['CAP-NVY', 'QueryBird Cap (Navy)', 'Merch', 3200, 5, 1, '2026-11-20 09:00:00'],
      ['LEG-ADT', 'Legacy USB-A Adapter', 'Hardware', 1500, 0, 0, '2026-08-01 09:00:00'],
    ]
    for (const p of products)
      insertProduct.run(...p)

    const insertOrder = db.prepare('INSERT INTO orders (customer_id, status, total_cents, notes, metadata, created_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const insertItem = db.prepare('INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) VALUES (?, ?, ?, ?)')
    const orders: Array<{ customerId: number, status: string, notes: string | null, meta: string, createdAt: string, deletedAt: string | null, items: Array<[number, number, number]> }> = [
      { customerId: 1, status: 'paid', notes: 'Invoice sent', meta: '{"source":"web","coupon":null}', createdAt: '2026-12-01 10:00:00', deletedAt: null, items: [[1, 1, 3900], [5, 2, 2400]] },
      { customerId: 2, status: 'paid', notes: null, meta: '{"source":"web","priority":true}', createdAt: '2026-12-03 15:20:00', deletedAt: null, items: [[2, 1, 14900], [3, 1, 18900]] },
      { customerId: 3, status: 'shipped', notes: 'Express courier', meta: '{"carrier":"dhl"}', createdAt: '2026-12-05 09:45:00', deletedAt: null, items: [[4, 1, 24900], [6, 1, 4500]] },
      { customerId: 4, status: 'paid', notes: 'Team expansion', meta: '{"seats":4}', createdAt: '2026-12-08 11:30:00', deletedAt: null, items: [[2, 2, 14900]] },
      { customerId: 5, status: 'pending', notes: 'Awaiting wire confirmation', meta: '{"source":"invoice"}', createdAt: '2026-12-12 14:10:00', deletedAt: null, items: [[6, 1, 4500], [7, 1, 3200]] },
      { customerId: 6, status: 'shipped', notes: null, meta: '{"carrier":"ups"}', createdAt: '2026-12-15 16:05:00', deletedAt: null, items: [[3, 1, 18900], [5, 1, 2400]] },
      { customerId: 7, status: 'cancelled', notes: 'Duplicate order', meta: '{"reason":"duplicate"}', createdAt: '2026-12-18 12:00:00', deletedAt: '2026-12-18 12:15:00', items: [[1, 1, 3900]] },
      { customerId: 8, status: 'paid', notes: 'Annual budget', meta: '{"source":"web"}', createdAt: '2026-12-22 18:30:00', deletedAt: null, items: [[1, 2, 3900], [4, 1, 24900]] },
      { customerId: 1, status: 'refunded', notes: 'Switched to Lifetime', meta: '{"upgraded":true}', createdAt: '2026-12-24 09:10:00', deletedAt: '2026-12-24 09:30:00', items: [[1, 1, 3900]] },
      { customerId: 2, status: 'paid', notes: 'Holiday merch', meta: '{"gift":true}', createdAt: '2026-12-28 20:00:00', deletedAt: null, items: [[5, 3, 2400], [7, 2, 3200]] },
    ]
    for (const order of orders) {
      const total = order.items.reduce((sum, [, qty, price]) => sum + qty * price, 0)
      const res = insertOrder.run(order.customerId, order.status, total, order.notes, order.meta, order.createdAt, order.deletedAt)
      const orderId = Number(res.lastInsertRowid)
      for (const [productId, qty, price] of order.items)
        insertItem.run(orderId, productId, qty, price)
    }
  }
  finally {
    db.close()
  }
  return filePath
}
