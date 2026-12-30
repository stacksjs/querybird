/** Invented rows for the empty shell, until a real connection fills it. */
export const sampleTables = [
  { name: 'customers', rows: 1204 },
  { name: 'order_items', rows: 38211 },
  { name: 'orders', rows: 100000 },
  { name: 'payments', rows: 11987 },
  { name: 'products', rows: 342 },
  { name: 'users', rows: 1209 },
]
export const sampleViews = [{ name: 'monthly_revenue', rows: 24 }]
export const frameworkTables = [
  { name: 'failed_jobs', rows: 2 },
  { name: 'jobs', rows: 14 },
  { name: 'migrations', rows: 61 },
  { name: 'query_logs', rows: 8840 },
]

const customers = ['Ada Okafor', 'Grace Lindqvist', 'Mateo Ruiz', 'Yuki Tanaka', 'Noor Haddad', 'Sam Whitlock', 'Ines Carvalho', 'Tomasz Wrona']
const statuses = ['paid', 'shipped', 'draft', 'refunded']

export interface SampleOrder { id: string, customer: string, status: string, total: string, items: number, note: string | null, created_at: string }

/** `count` orders. The id is past what a JavaScript number holds, so it travels as text. */
export function sampleOrders(count: number): SampleOrder[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(9007199254740993n + BigInt(index)),
    customer: customers[(index * 5) % customers.length]!,
    status: statuses[(index * 7) % statuses.length]!,
    total: `${20 + (index * 37) % 480}.${String((index * 13) % 100).padStart(2, '0')}`,
    items: 1 + (index * 3) % 9,
    note: index % 3 ? null : 'Leave at the front desk',
    created_at: `2026-12-${String(1 + index % 28).padStart(2, '0')} ${String(index % 24).padStart(2, '0')}:14:09.123456`,
  }))
}

export const orderColumns = [
  { key: 'id', label: 'id', type: 'string', width: 168, align: 'right' },
  { key: 'customer', label: 'customer', type: 'string', width: 170 },
  { key: 'status', label: 'status', type: 'string', width: 104 },
  { key: 'total', label: 'total', type: 'number', width: 96, align: 'right' },
  { key: 'items', label: 'items', type: 'number', width: 72 },
  { key: 'note', label: 'note', type: 'string', width: 190 },
  { key: 'created_at', label: 'created_at', type: 'string', width: 236 },
]
