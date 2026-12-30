export interface UseCaseDetail {
  slug: string
  name: string
  icon: string
  headline: string
  summary: string
  highlights: readonly string[]
  workflowNote: string
}

export const USE_CASES: readonly UseCaseDetail[] = [
  {
    slug: 'stacks-developers',
    name: 'Stacks developers',
    icon: 'i-hugeicons-layers-01',
    headline: 'One click from buddy db:open to your models, relations, and migrations.',
    summary: 'Skip copying credentials out of .env files. QueryBird detects your local Stacks projects, groups framework tables separately, and validates edits through your real models.',
    highlights: [
      'Auto-discovers projects registered in ~/.stacks/projects',
      'Shows legal next state transitions and enum dropdowns while editing',
      'Turns column changes into model attribute diffs and generated migrations',
      'Dedicated tabs for Migrations, Queue, Slow queries, and Audit logs',
    ],
    workflowNote: 'Run `buddy db:open orders` from any Stacks project to jump straight to the table.',
  },
  {
    slug: 'solo-developers',
    name: 'Solo developers',
    icon: 'i-hugeicons-computer',
    headline: 'All local databases free forever, with zero tab or filter limits.',
    summary: 'Drop a SQLite file on the window or paste a DATABASE_URL and start working. Open as many tabs and filters as you need without hitting a paywall on localhost.',
    highlights: [
      'No 2-tab or 2-filter cap on local databases',
      'Instant schema diagram SVG export and SQL formatting',
      'One-time $39 Pro license when you need remote teams, AI, or MCP',
    ],
    workflowNote: 'Works natively with SQLite, PostgreSQL, MySQL, MariaDB, Turso, DynamoDB, and Redis.',
  },
  {
    slug: 'agencies',
    name: 'Agencies and multi-client teams',
    icon: 'i-hugeicons-folder-02',
    headline: 'Keep every client project color-coded, tunneled, and isolated.',
    summary: 'Switch between dozens of client databases with Cmd+K, badge colors, reusable SSH bastion profiles, and strict environment tags.',
    highlights: [
      'Connection badge colors stay on the icon so they never mimic status alerts',
      'Reusable SSH profiles with jump-host support and keychain secrets',
      'Production connections lock to read-only by default',
    ],
    workflowNote: 'Paste a client .env snippet into New Connection to populate host, port, user, and database safely.',
  },
  {
    slug: 'support-read-only',
    name: 'Support engineers on read-only production',
    icon: 'i-hugeicons-square-lock-02',
    headline: 'Investigate live incidents without the risk of an accidental write.',
    summary: 'Lock production connections to read-only at the database session level, keep sensitive customer fields masked, and trace related records across tables.',
    highlights: [
      'Database-enforced read-only sessions (PostgreSQL, MySQL, SQLite)',
      'Hidden, sensitive, and encrypted columns stay masked until explicitly revealed',
      'Follow foreign keys and model relations in one click',
    ],
    workflowNote: 'Even raw SQL tabs and MCP tools respect the connection read-only lock.',
  },
  {
    slug: 'from-phpmyadmin',
    name: 'Moving off phpMyAdmin or browser admin tools',
    icon: 'i-hugeicons-arrow-data-transfer-horizontal',
    headline: 'A fast native window instead of a browser tab on a remote server.',
    summary: 'Stop exposing database admin panels on public URLs. Connect over SSH from your desk with transactional edits, SQL review, and saved queries.',
    highlights: [
      'No web-accessible admin panel to patch or lock behind IP rules',
      'Fast local keyboard navigation with Cmd+P and Cmd+K',
      'Transactional CSV and JSON import/export with exact formatting',
    ],
    workflowNote: 'Close the remote admin port and connect over SSH port forwarding instead.',
  },
] as const

export const useCaseBySlug = (slug: string): UseCaseDetail | undefined =>
  USE_CASES.find(item => item.slug === slug)
