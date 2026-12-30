/**
 * Single source of truth for QueryBird pricing, in integer minor units (cents).
 * Used by both the desktop licensing UI and the querybird.org marketing site.
 */
export interface QueryBirdPlan {
  id: 'free' | 'standard' | 'lifetime'
  name: string
  priceCents: number
  interval: 'forever' | 'once'
  devices: number | null
  updatesMonths: number | null
  summary: string
  features: string[]
}

export const PLANS: readonly QueryBirdPlan[] = [
  {
    id: 'free',
    name: 'Local',
    priceCents: 0,
    interval: 'forever',
    devices: null,
    updatesMonths: null,
    summary: 'Free for every local database, with no tab, window or filter limits.',
    features: [
      'SQLite, MySQL, MariaDB, PostgreSQL, SingleStore, Vitess, Turso, DynamoDB and Redis on this computer',
      'Unlimited tabs, windows, saved queries and filters',
      'Staged transactional editing with SQL review and undo',
      'Local Stacks project discovery, model relations and migration previews',
    ],
  },
  {
    id: 'standard',
    name: 'Pro',
    priceCents: 3900,
    interval: 'once',
    devices: 2,
    updatesMonths: 12,
    summary: 'Pay once. Keep forever, with 1 year of updates on 2 devices.',
    features: [
      'Everything in Local',
      'Remote servers, SSH tunnels and deployed Stacks cloud targets',
      'AI assistant with your own API key (Anthropic, OpenAI or Ollama)',
      'Opt-in local MCP server with scoped read/write tokens',
      'Schema diagram export and priority updates',
    ],
  },
  {
    id: 'lifetime',
    name: 'Lifetime',
    priceCents: 14900,
    interval: 'once',
    devices: 4,
    updatesMonths: null,
    summary: 'Pay once for lifetime updates across up to 4 devices.',
    features: [
      'Everything in Pro',
      'Lifetime updates with no annual renewal',
      'Up to 4 activated devices',
    ],
  },
] as const

export function formatPlanPrice(cents: number): string {
  if (cents === 0)
    return 'Free'
  const dollars = cents / 100
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`
}
