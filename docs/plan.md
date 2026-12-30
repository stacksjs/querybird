# QueryBird: a database app for Mac, Windows and Linux with Stacks built in

**Contents:** 1 Context · 2 Decisions · 3 How it wins · 4 Architecture · 5 Desktop models · 6 Website models · 7 Routes, actions, jobs · 8 Engines · 9 Safety · 10 What QueryBird understands about a Stacks project · 11 Stacks packages used · 12 Interface (stx and Craft) · 13 Marketing site · 14 Work in other repos · 15 Phases · 16 Verification · 17 Standing rules · 18 What needs you

## 1. Context

You want a TablePlus competitor, scaffolded with `./buddy new` and marketed as **QueryBird**, supporting every database Stacks supports and deeply integrated with Stacks.

TablePlus sees anonymous tables. QueryBird must match it on daily work (browse, edit, query, export) and win where it understands the application behind the database: models, relations, validation, migrations, deployed servers.

This plan comes from reading the framework source, three sibling desktop apps and TablePlus's own pages. Nothing has been built or run. Items marked **unproven** get tested in Phase 0.

## 2. Decisions

| Topic | Decision | From |
|---|---|---|
| Databases at launch | SQLite, MySQL, PostgreSQL, SingleStore, Vitess, Turso/libSQL, DynamoDB, plus Redis. MariaDB tested as a MySQL variant | You |
| Platforms | Mac, Windows and Linux together | You |
| Pricing | As TinkerBelle: free for local databases; Pro $39 once (1 year of updates, 2 devices) or $149 lifetime | You |
| Domain | querybird.org, in your Porkbun account | You |
| 1.0 | Never without your specific approval; 0.x until then | TinkerBelle |
| Upstream first | Anything missing or broken in Stacks, stx, Craft or another dependency is fixed in its own repo , pushed to `origin/main` as you, released, then used here. No workarounds in QueryBird (section 17) | You |
| Marketing site | The BugHQ and ProjectsHQ bento style, in Stacks blue (section 13) | You |
| Window | Craft web view plus a local agent, one codebase for three platforms | Mine |
| Local data | **Real Stacks models**, not a hand-written store. Postline already ships this way, with 36 models | Mine |
| Runtime | **Compiled Bun**, about 116 MB. TinkerBelle's slim runtime cannot be used: its source throws for every MySQL and PostgreSQL connection | Mine |

## 3. How it wins

| | TablePlus (checked 2026-12-29) | QueryBird |
|---|---|---|
| Free version | 2 tabs, 2 windows, 2 filters | No such limits on local databases |
| Price | $99 for 1 device, $129 for 2 | $39 for 2 devices |
| Connecting to an app | Type in credentials | Lists your Stacks projects, one click |
| Deployed databases | SSH by hand | Reads servers from the project's deploy config |
| Editing a row | Raw `UPDATE` | Raw, or through the model so validation and hooks run |
| Changing a table | Runs `ALTER` | Changes the model and generates the migration |
| Relations | Foreign keys | Foreign keys plus model relations, which Vitess and SingleStore lack |
| Sensitive data | Shown | Columns the model marks sensitive are masked |
| Engines | 24 | 8. The site says so plainly |

**Parity needed to be credible:** inline editing with review, stacked filters, SQL completion and formatting, history and saved queries, Cmd+P, tabs and split panes, structure editing, import/export, SSH and TLS, safe modes, process list, users and privileges, diagram, backups, AI assistant, MCP server.
**After launch:** dashboards, database compare and sync, scheduled backups, team sharing, iOS.

## 4. Architecture

```
Craft window (stx screens) <- HTTP + streamed responses, loopback, session cookie -> Agent (compiled Bun)
                                                          |- Stacks routes, actions, config, models
                                                          |     -> querybird.sqlite (QueryBird's own data)
                                                          |- engine workers, one per open connection
                                                          |     -> the user's databases
                                                          |- one `buddy tinker --serve` per open project
                                                          |- ssh tunnels
                                                          `- OS keychain
```

- **Config:** `desktop.webview` with `agent: { entry: 'app/Desktop/Agent.ts', appRoutes: true, config: true, database: { filename: 'querybird.sqlite' }, views: 'resources/desktop' }`. The framework then compiles migrations into the app, backs up before each upgrade, and refuses a database written by a newer version.
- **Two databases that never mix.** Stacks' ORM uses one process-wide connection, which stays on `querybird.sqlite`. User databases are opened only by the engine workers with their own explicit connections.
- **One project, two schemas.** The website and the app share a repo but not tables:

| | Desktop | Website |
|---|---|---|
| Models | `app/Models/Desktop/` | `app/Models/Site/` plus chosen framework models |
| Chosen by | `database.models.include` in `config/database.ts`, switched on `QUERYBIRD_SCHEMA` | same |
| Migrations | `DB_MIGRATIONS_PATH=database/desktop` | `database/migrations` |
| Snapshot | own `DB_SNAPSHOT_PATH` | default |

  Without this split the app would ship the website's order and customer tables, as Postline ships 123 table migrations today.
- **Large results** stream over a normal response, not a WebSocket, because `buddy dev:desktop` doesn't support WebSockets.
- **Compiled-app rules:** import models and helpers explicitly (no auto-imports there), import jobs statically and run them on timers, and embed anything normally read from disk.

### Folder layout

| Path | Contents |
|---|---|
| `app/Desktop/` | `Agent.ts`, `Prepare.ts` (encryption key, data folder), `schedule.ts` |
| `app/Models/{Desktop,Site}/` | Sections 5 and 6 |
| `app/Actions/{Desktop,Site}/`, `app/Validators/` | Section 7 |
| `app/QueryBird/engines/` | One adapter per engine family |
| `app/QueryBird/sql/` | Completion, formatting, conversion to Stacks code |
| `app/QueryBird/stacks/` | Project discovery, tinker session, model view |
| `app/Billing/plans.ts` | The only place prices live, in integer cents |
| `resources/desktop/`, `resources/views/` | App screens (12.6); website pages (13.4) |
| `resources/components/`, `resources/stores/` | `Qb*` components and shared state (12.6, 12.7) |
| `config/desktop.ts`, `config/css.ts` | Craft window (12.4); Studio colors (12.3) |
| `config/address.ts` | Every address, derived from `APP_URL` |

## 5. Desktop models

All use `defineModel` with validation rules and factories, plus `useUuid` and `useTimestamps`. All set `ownership: false` with no generated API, because one person owns the file. No soft deletes: they make writes asynchronous and nothing here needs them.

| Model | Attributes | Relations | Notes |
|---|---|---|---|
| **ConnectionGroup** | name, color, position | hasMany Connection | |
| **SshProfile** | name, host, port, user, auth (agent, key, password), identityFile, jumpHost, hostKeyFingerprint, secretRef | hasMany Connection | |
| **StacksProject** | path (unique), name, registryId, stacksVersion, capabilities (json), lastSeenAt | hasMany Connection | `capabilities` records which buddy commands that project has |
| **Connection** | name, engine (9 values), source (manual, project, server, url, file), host, port, username, database, filePath, options (json), tlsMode, secretRef (hidden), environment (local, staging, production, unknown), accessMode (readonly, confirm, full), aiAccess (off, schema, rows), mcpAccess (off, read, write), color, position, lastOpenedAt | belongsTo ConnectionGroup, SshProfile, StacksProject; hasMany the rest | Never holds a password |
| **CatalogSnapshot** | hash, payload (json), takenAt | belongsTo Connection | Instant sidebar and completion before connecting; shows schema changes over time |
| **Workspace** | name, layout (json), lastActiveAt | belongsTo Connection; hasMany WorkspaceTab | Restores windows after a restart |
| **WorkspaceTab** | kind (table, query, structure, diagram, key, item, migrations, processes), title, target (json), draft, viewState (json), pinned, position | belongsTo Workspace; hasMany ChangeSet | Unsaved SQL survives a crash |
| **TableView** | schemaName, tableName, name, filters, sorts, columns (json), isDefault | belongsTo Connection | Unique per connection, table and name |
| **QueryFolder** | name, position | hasMany SavedQuery | |
| **SavedQuery** | title, body, engine, variables (json), favorite | belongsTo QueryFolder, Connection (optional) | |
| **QueryRun** | body, normalizedBody, status (running, ok, failed, cancelled), source (editor, grid, import, assistant, mcp, project), durationMs, rowCount, affectedRows, errorCode, errorMessage, startedAt | belongsTo Connection, McpToken (optional) | `pruning()` by age and count; searched with plain matching over the pruned history; if that gets slow, Stacks learns to declare a search index on the model, so its migration is generated like every other; values masked with Stacks' query log rules |
| **ChangeSet** | status, sql, appliedAt, errorMessage | belongsTo Connection, WorkspaceTab; hasMany ChangeOperation | Uses `states`: draft to applying to applied or failed; draft to discarded |
| **ChangeOperation** | kind (insert, update, delete), schemaName, tableName, rowKey, before, after, position | belongsTo ChangeSet | `rowKey`, `before`, `after` use `encrypted: true`. Cleared once applied and the undo window closes |
| **Transfer** | kind (import, export, backup, restore), format, path, options (json), status, progress, rowsDone, rowsFailed, errorMessage | belongsTo Connection | |
| **AssistantThread** | title, provider, model | belongsTo Connection; hasMany AssistantMessage | |
| **AssistantMessage** | role, body, toolCalls (json), inputTokens, outputTokens | belongsTo AssistantThread | |
| **McpToken** | name, tokenHash (hidden), permission (read, write), connectionIds (json), lastUsedAt, revokedAt | hasMany QueryRun | Hash only. History shows what each agent ran |

- **Preferences** use `@stacksjs/settings`: appearance, editor, grid, safety defaults, AI, updates.
- **Keychain** holds database passwords, SSH passphrases, AI keys, the license token and the encryption key.
- **Deleting a connection** removes its secrets, history, tabs and snapshots in one action.

## 6. Website models

Used from the framework, listed explicitly so no unrelated shop tables arrive:

| Area | Models |
|---|---|
| Accounts | User (audit, passkeys, 2FA), PersonalAccessToken, MagicLinkToken, SocialAccount (GitHub) |
| Sales | Product, Customer, Order, Payment, PaymentWebhookEvent |
| Licensing | LicenseKey, LicenseActivation, LicenseSeat |
| Teams | Team, TeamMember, TeamInvitation |
| Email | Subscriber, SubscriberEmail, EmailList, EmailListSubscriber, Campaign, CampaignSend, EmailSuppression |
| Feedback | FeedbackToken, Board, BoardColumn, Card, CardAttachment |
| Operations | Error, QueryLog, Job, FailedJob, Notification, Release |

Both sides of a relation must be in the list. The exact closure gets settled when the first migration is generated.

**QueryBird's own:**

| Model | Attributes | Phase |
|---|---|---|
| **EngineRequest** | engine, email, note; one per email and engine | 6. Which database to add next |
| **MemberKey**, **Vault**, **VaultMember**, **VaultItem** | public keys, wrapped vault keys, encrypted payload, version | After launch. Team sharing where the server cannot read anything; the framework has nothing for this yet |

- Blog and changelog are Markdown, docs use BunPress, so the CMS bundle stays off.
- Two seeded Products (Standard, Lifetime) get their price from `app/Billing/plans.ts`.

## 7. Routes, actions, jobs

### Desktop (`routes/desktop.ts`, loopback and session cookie only)

| Resource | Actions |
|---|---|
| Connections | index, store, update, destroy, test, open, close, reorder, import (URL, `.env`, SSH config) |
| Catalog | show, refresh, search (Cmd+P) |
| Rows | page, count, related (follow a relation), cell (full value) |
| Queries | run (streamed), cancel, explain, format, complete |
| Changes | stage, review, apply, discard, undo |
| Structure | show, propose, apply, createMigration |
| Library | saved queries, folders, history, table views |
| Projects | index, open, models, migrations, drift, seed, runModelCode |
| Transfers | import preview, import, export, backup, restore, cancel |
| Server | processes, kill, users, privileges |
| Assistant, MCP | threads, send (streamed), approve; tokens, `/mcp` with its own bearer token |
| App | preferences, license, updates |

- **Middleware:** `ConnectionMode` (section 9) and `ProLicense`. The free tier is checked in the agent, not only hidden in the UI.
- **Events:** ConnectionOpened, ConnectionClosed, CatalogChanged, QueryFinished, ChangesApplied, LicenseChanged. Listeners are registered in code.
- **Timers:** prune history, refresh stale catalogs, reap idle tunnels, recheck license, check for updates.

### Website

| Need | Uses |
|---|---|
| Accounts, email, webhook, licenses, GitHub sign-in | `STACKS_DEFAULT_ROUTES=auth,email,payments,licensing,social` |
| Team routes | Declared by hand on `Actions/Teams/*`, to avoid mounting the whole dashboard |
| Checkout, thanks, latest download | TinkerBelle's `CheckoutAction` and `LatestDownloadAction` as the starting point |
| Update feed | Framework `desktop-updates` route |
| License portal (new) | See devices, release one, renew, resend key, receipts |
| Mail | Framework license, confirmation and invitation mails; new renewal reminder |
| Jobs | SendRenewalReminders, PruneQueryLogs, database backup |
| Gates | LicensePolicy, TeamPolicy |

**Checkout to key:** `licensePurchaseReference()` to Stripe checkout to `/webhooks/payments` to LicenseKey to email to activation in the app. This exists in Stacks. Renewal and seat purchase do not (section 14).

## 8. Engines

One interface: `connect, ping, catalog, page, run, cancel, applyChanges, explain, processes`. What each engine allows comes from `dialectCapabilities()` in `stacksjs/stacks: storage/framework/core/database/src/dialect.ts`, not name checks in the UI.

| Engine | Built on | Own behaviour |
|---|---|---|
| SQLite | `bun:sqlite` | Opened read-only when the connection is; WAL and attached files |
| MySQL, MariaDB | Bun `SQL` | Cancel with `KILL QUERY` from a second connection |
| PostgreSQL | Bun `SQL` | Schemas, enums, materialized views, extensions, `pg_cancel_backend` |
| SingleStore | Bun `SQL`, MySQL protocol | Shard and sort keys, no foreign keys |
| Vitess | Bun `SQL`, port 15306 | Keyspaces, shards, VSchema, replica targeting, online DDL only |
| Turso/libSQL | `createLibSQLSQL` in bun-query-builder | Hides what the server refuses: `VACUUM`, `ATTACH`, most `PRAGMA`s |
| DynamoDB | `DynamoDBClient` in bun-query-builder | Item view, key and index queries, warns before a full scan, PartiQL (to add) |
| Redis | Bun's Redis client | Key tree by `SCAN`, never `KEYS`; editors per type; TTL; memory |

**Honest status:** Stacks itself calls Turso experimental (tested on a local server only) and doesn't support DynamoDB as an ORM database. QueryBird opens both, but model features don't apply to DynamoDB.

## 9. Safety, from the first build

1. Edits are staged, shown as SQL, then applied in one transaction. Each `UPDATE` or `DELETE` matches the primary key **and** the original values, and must affect exactly one row or everything rolls back.
2. A table with no primary or unique key is read-only in the grid.
3. Where a transaction can span shards (Vitess, SingleStore), the review step says it may apply partially.
4. Modes per connection: read-only, confirm writes, full. Anything detected as production starts read-only.
5. Read-only is enforced by the database session where the engine allows. The SQL check is a second layer.
6. AI, MCP and model code use the same path. Every AI write needs a click.
7. `UPDATE` or `DELETE` without `WHERE` always asks.
8. 64-bit integers, decimals, dates and binary appear exactly as stored.
9. Row data goes to an AI provider only after opting in per connection. The default is schema only.
10. Columns marked `hidden`, `sensitive` or `encrypted` are masked in the grid, exports, AI and MCP until revealed.

## 10. What QueryBird understands about a Stacks project

**How it connects, fastest first**
1. `listProjects()` and `~/.stacks/projects` give the project list.
2. `model-snapshot.<dialect>.json` gives an instant schema without running project code.
3. The database is opened directly for grids and queries.
4. One `buddy tinker --serve` per project runs model code. It is an existing versioned protocol with `sql`, `explain`, `models`, `queue`, `cache`, `features`, and `readOnly` and always-rollback modes.
5. `buddy cloud:targets --json` lists deployed servers for SSH.

A project on an older Stacks loses only the features it lacks, and the app says which.

### From the model definition

| Declared in the model | In QueryBird |
|---|---|
| Relations, including through, polymorphic and pivots | Click through to related rows; pivots edited as lists; lines in the diagram |
| Validation rules and messages | Checked while editing, with the model's own message |
| Enum rules and casts | Dropdowns, switches, JSON and date editors |
| `states` | Only legal next values offered |
| `hidden`, `sensitive`, `encrypted`, `personal` | Masked, labelled, left out of exports unless chosen |
| Dashboard `fields` formats (money, bytes, image, badge) | The same display in the grid |
| `scopes` | One-click filters |
| `factory` | Generate realistic rows, never on production |
| `useSoftDeletes` | Hide deleted rows, restore |
| `useAudit`, `useActivityLog` | History panel for a row |
| `useUuid`, `useTimestamps`, `optimisticLocking` | Filled in and respected on edit |
| `taggable`, `categorizable`, `commentable`, `likeable` | Shown on the row instead of as loose tables |
| `belongsToTenant`, ownership | Tenant filter |
| `pruning()` | Count of rows about to be pruned |

**Editing through the model:** on a project connection you choose *Raw SQL* or *Through the model*. The second runs `Model.update()` in the tinker session, so validation, hooks, encryption and audit all happen.

### Migrations
- Pending, applied, stranded and orphaned from `migrate:status --json`; drift from `auditSchemaDrift()`; repairs from `migrate:align` (not available for MySQL).
- A structure edit becomes a model change, the generated migration, a diff to approve, and a separate step to run it. Changes Stacks holds back as destructive stay held and are explained.

### Framework tables with their own view

| Tables | View |
|---|---|
| `query_logs` | Slow queries with file, line, plan and suggestions |
| `jobs`, `failed_jobs`, `job_batches`, `dead_letter_jobs` | Queue with readable payloads, retry |
| `model_audits`, `activities`, `audit_chains`, `security_events` | Timeline |
| `notifications`, `notification_deliveries`, `outbox_messages`, webhook deliveries | Delivery status and errors |
| `app_settings`, `feature_flags`, `cache_entries` | Typed values |
| `roles`, `permissions` and pivots | Who can do what |
| `workflow_executions`, `workflow_steps` | Run history |

Framework and trait tables are grouped apart from the app's own in the sidebar.

### Both directions
- `buddy db:open [table]` opens QueryBird; "Open in QueryBird" from the Stacks dashboard and debugbar.
- `querybird://` links. Send a query to TinkerBelle as model code and back.
- "Open model" jumps to the file through Stacks' existing editor helper.
- Copy any query as `db` or model code. It says so when there is no equivalent.

## 11. Stacks packages used

| Where | Packages |
|---|---|
| Desktop agent | `desktop`, `router`, `actions`, `orm`, `database`, `query-builder`, `validation`, `settings`, `security` (encryption), `config`, `env`, `path`, `events`, `cache` (memory), `http`, `error-handling`, `datetime`, `strings`, `tinker`, `model-meta`, `ai` (by subpath: agent, client, MCP server), `commerce/licensing/client` |
| Website | `auth`, `socials`, `commerce`, `payments`, `email`, `newsletter`, `notifications`, `queue`, `scheduler`, `feature-flags` (checkout, teams), `analytics` (AnalyticsHQ), `health`, `logging`, `storage` (downloads), `support` (HQ.support), `docs`, `cloud`, `dns`, `waf`, `compliance`, `debugbar` (dev) |
| Both | `ui`, `composables`, stx components, ts-css, `testing`, `faker`, `lint`, `git`, `skills` |
| Later | `i18n` (English at launch; strings kept in one place), `realtime` (live team editing), `charts` (dashboards), `mobile` (iOS) |
| Not used, and why | `cms` (Markdown is enough). In the agent: `scheduler` and job discovery (read files from disk), `search-engine` (the history is small enough to search directly), `notifications` (Craft's native ones), the main `commerce` entry (pulls in server models) |
| Not relevant | `sms`, `telephony`, `calendar-api`, `maps`, `video`, `audio`, `chat`, `browser-extension`, `whois`, `sites`, `forms` |

Skills to read before each part: `stacks-models`, `stacks-migrations`, `stacks-actions`, `stacks-licensing`, `stacks-payments`, `stacks-auth`, `stacks-ai`, `stacks-stx`, `stacks-ts-css`, `stacks-design-taste`, `stacks-deploy`, `stacks-marketing`.

## 12. Interface: stx inside a Craft window

QueryBird uses the layout of the Stacks admin panel's current **Studio** look: a tinted window, a sidebar of capsule rows with small blue icon badges, and the work on a floating rounded card. Sources: `stacksjs/stacks: storage/framework/defaults/views/dashboard/layouts/default.stx`, `stacksjs/stacks: storage/framework/defaults/styles/dashboard-theme.css` (`badges` rules), `stacksjs/stacks: storage/framework/defaults/views/dashboard/composables/dashboard-themes.ts` (`STUDIO_THEME`). `public/images/screenshots/dashboard.png` shows the design from January 2025; don't copy it.

### 12.1 The window

```
+------------------------+------------------------------------------------------+
| (o o o)  [hide]   [?]  | +--------------------------------------------------+ |
| [ Search          ^P ] | | shop / orders      [Local] [Refresh] [+] [Theme] | |  top bar, 44
| [ shop   MySQL     v ] | | orders x | Query 1 * | users |               [+] | |  tabs, 36
|                        | | [status = paid x] [+ Filter]           [Columns] | |  filters, 40
| FAVORITES              | |--------------------------------------+-----------| |
|  # orders              | | id | customer  | status | total      | Row       | |
| TABLES              42 | |  1 | Ada  ->   | paid   | $120.00    | id      1 | |
|  # customers           | |  2 | NULL      | draft  | $80.00 *   | status  v | |
|  # orders       12,431 | |  3 | Grace ->  | paid   | $42.50     | Related   | |
| VIEWS                  | |--------------------------------------+-----------| |
| FRAMEWORK            > | | 1 change            [Discard]  [Review changes]  | |  only with edits
| [settings]   [Local v] | | 1-300 of 12,431 | 14 ms | MySQL 8.4 | Read/write | |  status, 28
+------------------------+------------------------------------------------------+
        240 px                     card: 8 px gap, 10 px radius
```

### 12.2 What carries over from the admin panel

| Part | Admin panel today | QueryBird |
|---|---|---|
| Sidebar | 240 px, collapsible, Alt+Shift+B | Same, plus dragging to 200-400 px |
| Strip beside the window buttons | 46 px; hide button left, shortcuts right | Same |
| Search capsule | 32 px, 9 px radius, opens the palette | Same |
| Project switcher | Below search | Connection switcher |
| Rows | 30 px capsules, 15 px radius; selected row is glass | Same |
| Icon badge | 20 x 16 px, accent blue | Same; the icon names the kind (table, view, key, function) |
| Footer | 46 px, settings on the left | Same; access mode on the right |
| Card | 8 px gap, 10 px radius, hairline and soft shadow | Same |
| Top bar | 44 px, icon + section / page | Connection / object, then actions |
| Buttons | Pills; quiet gray secondary | Same |
| Motion | 160, 220, 300 ms; off for reduced motion | Same; none in the grid or on tab switches |
| Smallest text | 11 px | Same |

**Deliberately different:** the card itself doesn't scroll in a workspace, only the grid or editor inside it does. Project screens (migrations, queue, audit) scroll like admin pages, use its card style, and have no tab-specific bars.

### 12.3 Colors and type

| Token | Light | Dark |
|---|---|---|
| window / canvas | `#eff1f6` / `#fdfdfe` | `#171b22` / `#11151b` |
| surface / muted surface | `#ffffff` / `#f3f4f7` | `#1d222a` / `#262c36` |
| text / muted text | `#20242c` / `#5d6472` | `#e3e8f1` / `#9aa4b3` |
| border | `#e2e5eb` | `#303743` |
| accent / fill | `#1747c9` / `#1747c9` | `#7ea3ff` / `#2f5fe6` |

- `config/css.ts` **imports `STUDIO_THEME`** and writes these as `--qb-*` variables, so the two apps can't drift apart. No hex values in components.
- The same file maps them onto the stx library's variables: `--stx-accent`, `--stx-surface`, `--stx-panel`, `--stx-line`, `--stx-fg`, `--stx-fg-muted`, `--stx-field`, `--stx-grid-*`, `--stx-split-*`.
- Blue is the only accent. Green, amber and red are only for status, always with an icon or word.
- A connection's own color shows on its badge only, so it can't be mistaken for a status. Production shows a lock and the word "Production".
- System font for the interface; monospace for SQL and cell values. Grid rows 24, 28 (default) or 34 px.
- Icons: hugeicons classes only.

### 12.4 Craft window setup

```ts
// config/desktop.ts
webview: {
  appName: 'QueryBird',
  window: {
    width: 1360, height: 860,
    titlebarHidden: true,
    frameAutosave: 'querybird-main',
    arguments: ['--persistent-storage', '--web-window-material', '--no-web-chrome-controls'],
  },
  agent: { /* section 4 */ components: ['resources/components', 'node_modules/@stacksjs/components/src/ui'] },
}
```

| Setting | Why |
|---|---|
| `--persistent-storage` | Without it each macOS window has an empty store, so a second window lacks the session cookie |
| `--web-window-material` | Real macOS material behind the page. The sidebar-only variant is pinned to a light tint and looks wrong in dark mode |
| `--no-web-chrome-controls` | QueryBird draws its own sidebar button |
| Minimum size 960 x 600 | No config key exists; call `nativeWindow.setMinSize` at start |

| | macOS | Windows, Linux |
|---|---|---|
| Title bar | Hidden; window buttons float over the 46 px strip | The normal system title bar stays above the page |
| Room for buttons | `--craft-window-controls-width`, 0 in fullscreen | Variable absent, falls back to 0 |
| Background | Material, tinted with the window color | Solid window color with the Studio wash |
| Menu | One bar for the app | A bar per window, set by each window |
| Window position | `frameAutosave` | Saved by the agent on move and resize |
| Inactive window | Badges lose color through `html[data-craft-window-active="false"]` | Browser focus events |

- **Dragging:** `data-craft-drag` on the strip and top bar. Buttons, links, inputs and tabs are excluded automatically. No hand-written drag code.
- **Sidebar hidden:** the top bar moves right of the window buttons, as in the admin panel.
- **Bridge:** import from `@stacksjs/desktop/browser` only, wrapped in `resources/functions/desktop-bridge.ts`. The package root pulls Node modules into the page.
- Closest working example: Postline's `resources/components/WorkspaceShell.stx`, `config/css.ts` and `config/desktop.ts`.

**Native features and their fallback**

| Need | Craft | Otherwise |
|---|---|---|
| Open or save a file | `showOpenDialog`, `showSaveDialog` | File input, download |
| Right-click menu | `contextMenu.pick` | stx `ContextMenu` |
| Drop a `.sqlite`, `.csv` or `.sql` | `fileDrop`, gives the path | Browser drop, contents only |
| Long job finished | `notifications.show` when the window is inactive | Toast |
| Light or dark | `useMediaQuery('(prefers-color-scheme: dark)')`; `setAppearance` on macOS | Same query |
| Save, don't save, cancel | Built in stx: Craft's message box offers two buttons at most | Same |
| Updates | The agent's `/__desktop/update`, on all three systems | Hidden when run from source |

### 12.5 Windows

| Window | View | Opened by |
|---|---|---|
| Main | `index.stx`, connections; becomes the workspace when one opens | Launch |
| Workspace | `workspace.stx?ws=<uuid>` | Cmd+Shift+N, "Open in new window" |
| Settings | `settings.stx`, stx's `SettingsWindow` at 715 x 640 | Cmd+, |

- One workspace per connection per window. Opening it again raises the existing window.
- Every child window passes `persistentStorage: true`. Craft allows 16 windows.
- Windows stay in step over one `BroadcastChannel('querybird')`: connection, preference, theme and license changes. The agent's database is the truth; messages only say what to reload.
- Preferences and tabs never live only in localStorage: the agent's port can change, and with it the browser storage.

### 12.6 Files

```
resources/desktop/            index.stx  workspace.stx  settings.stx  assets/ (fonts, images)
resources/desktop/layouts/    app.stx (head, theme before first paint, CSP)
resources/components/
  shell/       QbShell  QbSidebar  QbConnectionSwitcher  QbTopBar  QbTabStrip  QbStatusBar  QbPalette
  connect/     QbConnectionList  QbConnectionForm  QbProjectCard  QbSshFields
  table/       QbTableTab  QbFilterBar  QbGrid  QbCellEditor  QbInspector  QbRelated  QbChangeBar  QbReview
  query/       QbQueryTab  QbEditor  QbResults  QbPlan  QbMessages  QbHistory
  structure/   QbStructureTab  QbColumnEditor  QbIndexList  QbMigrationPreview  QbDiagram
  project/     QbMigrations  QbQueue  QbSlowQueries  QbAudit
  engines/     QbRedisKeys  QbRedisValue  QbDynamoItems
  assistant/   QbAssistant  QbToolApproval
resources/stores/             connections  catalog  tabs  changes  preferences  license  windows
resources/functions/          agent-client.ts  desktop-bridge.ts  commands.ts  result-stream.ts  cell-format.ts
```

The `Qb` prefix matters: the framework defaults contain components with common names, including another `CodeEditor`. TinkerBelle's single page grew to 4,428 lines; here no component goes past about 300.

### 12.7 State

| Lives in | What |
|---|---|
| Agent database | Connections, tabs, drafts, column widths, filters, history, preferences |
| stx stores (`defineStore`) | Lists and selections several components share |
| Component signals | Menus, focus, form drafts |
| Plain objects, **never signals** | Result rows. They go to the grid with `componentApi(grid).setRows()` |

- Tabs save 300 ms after a change, and at once when a window closes.
- The last 8 used tabs stay mounted. Older ones keep their position and filters and reload rows when shown.
- `agent-client.ts` is the only code that calls `fetch`. It adds the CSRF header, retries once after a stale token, and returns SQL errors as data with the position in the query.
- If the agent stops answering, a bar over the card says so and offers a restart. Drafts are kept.

**Result stream** (newline-separated JSON over a normal response, as TinkerBelle does):

```
{"t":"columns","columns":[{"name":"id","type":"bigint","align":"right"}]}
{"t":"rows","rows":[["9007199254740993","Ada"]]}
{"t":"notice","level":"warning","text":"..."}
{"t":"done","rows":300,"ms":14}      or  {"t":"error","message":"...","line":2,"column":14}
```

Numbers a browser would round travel as text. Rows are drawn once per frame. Cancel stops both the response and the query on the server.

### 12.8 Screen by screen

**Connections (first screen).** Sidebar: All, This Mac, Stacks projects, Servers, groups. Card: search, then rows with badge, name, engine, host, environment and last opened. Detected Stacks projects come first with one **Open** button. Actions: New connection, Open file, Paste a database URL.
- *First run:* found projects, or three choices (project, file, server). No tour.

**Connection form (drawer).** Pick the engine, then only the fields it needs. Pasting a URL fills everything. Sections: Server, TLS, SSH, Safety, AI access. **Test** reports each step separately (SSH, TLS, sign-in, version), so the message says which one failed.

**Sidebar in a workspace.** Favorites, Tables, Views, Functions, then on a Stacks project App, Traits, Framework, and a Project group (Migrations, Queue, Slow queries, Audit). Redis shows a key tree, DynamoDB its tables and indexes. Typing filters at once. Single click previews in a reusable tab, double click keeps it. Right click: open, open in new window, structure, copy name, copy as model, export, empty, drop.

**Table tab.**
- *Filter bar:* column, operator, value as chips; model scopes as ready-made chips; "Edit as SQL".
- *Grid:* 300 rows a page, fetched ahead while scrolling. Sorting and filtering happen in the database, never on just the loaded page.
- *Inspector:* the right pane, 280-480 px, over the grid when the window is under 1200 px. Shows every field with a proper editor, related rows, and history when the model is audited.
- *Change bar:* appears with the first edit.

| Cell | Looks like |
|---|---|
| NULL / empty text | Muted italic `NULL` / muted `empty` |
| Edited | Blue wash and a corner dot; old value on hover |
| New row / deleted row | Green wash with `+` / red wash, struck through |
| Changed by someone else | Amber with a warning icon; choose theirs or yours |
| Sensitive | Dots with a reveal button |
| Foreign key | Arrow on hover; Cmd+click follows it |
| Long text, JSON | One line; opens in the inspector |
| Binary | Size and type; save or preview |

*Editing:* Enter or double click edits, Tab moves, Escape cancels. Editors follow the column or model: dropdown for enums, only legal next values for states, date picker, JSON editor, record search for relations. A failed model rule shows the model's own message under the cell.

**Review changes (drawer, Cmd+S).** The exact SQL, grouped by table, with each before and after. Shows the connection and environment, and says when an engine could apply only part. **Apply** runs it; on production you type the connection's name first. A failure keeps every edit and marks the row responsible.

**Query tab.** Editor above, results below in a movable split.
- Completion from the catalog snapshot, so it works before the connection is ready: tables, columns, aliases, joins from relations, functions.
- Cmd+Return runs the statement at the cursor, or the selection. Cmd+Shift+Return runs all, one result tab per statement.
- Tabs under the editor: Results, Messages, Plan. Errors are underlined at the reported position.
- Header: Run or Stop with elapsed time, Format, Save, History, Copy as Stacks code.
- Results that map to one table with its key can be edited; others say why not.

**Structure tab.** Columns, Indexes, Relations, Options, SQL. On a Stacks project the button reads **Create migration** and shows the model change beside the generated SQL. Elsewhere it reads **Review changes**.

**Diagram.** stx `GraphView`: tables as expandable nodes, model relations solid, foreign-key-only lines dashed. Export as image.

**Project screens.** Migrations in three groups (pending, applied, needs attention); Queue with retry; Slow queries with file and line; Audit as a timeline.

**Assistant.** A right pane, not a separate screen. It states what it can see ("Structure only" or "Structure and rows"). SQL it writes opens in a tab. Each write needs its own approval, with the SQL shown.

**Settings.** General, Appearance, Editor, Grid, Safety, AI, MCP, License, Updates.

**Every screen has written states:** loading (skeleton after 250 ms, as in the admin panel), empty, error with the next step, no permission, disconnected, read-only, Pro only. Pro features stay visible with one line on what they do, and never interrupt a task.

### 12.9 Commands and keys

One registry in `commands.ts` (`id, title, shortcut, when, run`) feeds the menu bar, palette, right-click menus and shortcut help. That keeps them from disagreeing.

| Keys | Does | | Keys | Does |
|---|---|---|---|---|
| Cmd+P | Open anything | | Cmd+Return | Run statement |
| Cmd+K | Same palette, databases only | | Cmd+. | Stop |
| Cmd+T / Cmd+W | New / close tab | | Cmd+S | Review changes, save query |
| Cmd+Shift+W | Close window | | Cmd+F | Filter or find |
| Cmd+1-9 | Go to tab | | Cmd+R | Refresh |
| Cmd+D / Cmd+Shift+D | Split right / down | | Cmd+I | Inspector |
| Alt+Shift+B | Sidebar | | Cmd+, | Settings |

- Cmd is Ctrl on Windows and Linux. Editor keys are checked against this list so none collide.
- **Install a complete menu.** Craft's default takes Cmd+W for closing the window and Cmd+R for reloading the page. Use `standardMenus.leading()` and write View, Query, Go and Window here, because `standardMenus.window()` also claims Cmd+W.
- Write shortcuts as `cmd+...`. Craft's parser doesn't know `CmdOrCtrl`.
- On Windows and Linux the menu takes a key before the page sees it, so a key belongs to the menu **or** the page, never both. Running a query stays with the editor.
- The menu has two levels, no submenus.

### 12.10 stx rules that prevent known failures

| Rule | Otherwise |
|---|---|
| Declare signals in the file's own `<script client>`; share through stores | Silently not reactive |
| `:for` and `:if` for live data; no `@foreach` inside an element with a `:binding` | Raw template text or an empty list |
| `<script server>` holds build-time constants only | It runs once at build, so every user sees the builder's data |
| Query strings, not dynamic routes | The desktop build is static |
| `x-model` on a bare signal | Nested expressions aren't written back |
| `:class="fn()"` for changing classes | `{{ }}` in `class` doesn't update |
| No throwing during setup | The page looks right and nothing works |
| Fonts and images under `resources/desktop/assets` | Missing from the packaged app |
| Values reach the page as text, never HTML | A database row could run a script in the app |
| Content security policy copied from TinkerBelle's `embedded-views.ts` | The default desktop build sets none |
| The build fails on invalid inline script | A broken page ships unnoticed |

Read `stacks-stx`, `stacks-composables`, `stacks-ts-css` and `stacks-design-taste` before starting.

### 12.11 Accessibility

- Everything works from the keyboard. F6 moves between sidebar, tabs, content and inspector.
- The grid keeps its `role="grid"` and row and column numbers while drawing only visible rows. Edits, errors and row counts are announced.
- Contrast of at least 4.5:1 in both themes. Color is never the only sign.
- Focus returns to where it was when a drawer or palette closes.

## 13. Marketing site, in the BugHQ and ProjectsHQ style

[bughq.org](https://bughq.org) and [projectshq.org](https://projectshq.org) now share one look: a "cinema bento" of rounded panes with thin gaps, a live product window on a colored backdrop, and no script in the page's own markup. QueryBird uses the same layout in Stacks blue, so it reads as part of the family.

| Source | Take from it |
|---|---|
| `stacksjs/stacks: docs/guide/rex-style-marketing-page.md` | The written recipe. Follow it step by step |
| `projectshq` | Main template: `resources/views/index.stx`, `layouts/site.stx`, `resources/data/{home,home-css,highlight,features,useCases,competitors,screens,structuredData}.ts`, `SiteHeader`, `SiteFooter`, `ProductShot` |
| `bughq` | How to show a code fix next to a result. |

### 13.1 Look

| Part | Value |
|---|---|
| Page | Up to 120rem wide, 6 px padding and 6 px gaps |
| Panes | 14 px radius, one hairline border, inner padding `clamp(1.5rem, 4.2vw, 4rem)` |
| Hero | Three columns: `minmax(310px, 380px)`, `2.35fr`, `0.92fr`; fills the first screen (660-940 px) |
| Type | Inter, with JetBrains Mono for code. Hero title `clamp(1.9rem, 2.4vw, 2.5rem)`, weight 600 |
| Section headings | A bright sentence that runs on into a muted one. No small labels above them |
| Buttons | Pills, 2.65rem high; the main one ends in a round arrow |
| Header | Hidden on the first screen on desktop, slides in after the hero. Always present on phones, on keyboard focus, and in browsers without scroll timelines |

| Token | Light | Dark |
|---|---|---|
| canvas (gaps) | `#e6e9f1` | `#0a0d12` |
| pane / inner pane | `#fdfdfe` / `#f3f4f7` | `#11151b` / `#1d222a` |
| text | `#20242c` | `#e3e8f1` |
| accent | `#1747c9` | `#7ea3ff` |
| main button | `#1747c9`, white text | `#e3e8f1`, dark text |

- Pane, text and accent colors come from `STUDIO_THEME`, as in the app. Only the canvas is new.
- **Backdrop:** a gradient from `#2f5fe6` through `#12275e` to `#0b0f1a`, continuous across the two right-hand panes, with one large, faint wing from the logo. Solid base color underneath, so contrast can be measured.

### 13.2 Home page

```
+----------------+-----------------------------------+--------------+
| Free for local |  backdrop                [Pause]  |  backdrop    |
|                |  +-----------------------------+  |  +--------+  |
| (bird)         |  | shop / orders      Local    |  |  |Order.ts|  |  1 hero
| The database   |  | grid, edit,     | row       |  |  | rule   |  |
| app that knows |  | review, apply   | inspector |  |  | that   |  |
| your models.   |  |-----------------------------|  |  | said no|  |
| [Download ->]  |  | rows   | time   | changes   |  |  +--------+  |
+----------------+-----------------------------------+--------------+
| Tabs: Browse, Edit, Query, Migrations, Servers                    |  2 explorer
+-------------------------------------------------------------------+
| Eight engines, each with its honest status                        |  3 engines
+--------------------------------+----------------------------------+
| Six steps, one open at a time  | dot grid with that step's output |  4 workflow
+--------------------------------+----------------------------------+
| Mac, Windows, Linux            | Free, $39, $149                  |  5 pair
+--------------------------------+----------------------------------+
| Eight strengths, icon and one line each                           |  6 pillars
+--------------------------------+----------------------------------+
| Questions, answered.           | Download + "Coming from" links   |  7 close
+--------------------------------+----------------------------------+
```

**1. Hero.** Draft copy:
- Pill: "Free for local databases"
- Title: "The database app that knows your models."
- Lead: "Browse, query and edit eight databases. Open a Stacks project and its relations, rules and migrations come with it."
- Buttons: **Download**, **See the Stacks features**. Snippet: `buddy db:open orders`. "Runs on": Mac, Windows, Linux icons.

The siblings put a phone in the third pane. QueryBird has no phone app, so it shows the **model file** instead. That is the point TablePlus can't make.

One story on one clock, about 8 seconds, played once:

| At | Window | Model pane |
|---|---|---|
| 0.6 s | Project `shop` opens, tables appear | `Order.ts` |
| 2.2 s | `orders` fills with rows | Relation line lights up |
| 3.0 s | Follow order to customer | |
| 3.9 s | Status changed from `paid` to `draft` | |
| 4.7 s | Refused, with the model's message | The `states` line lights up |
| 5.5 s | Changed to `shipped`, accepted | |
| 6.2 s | Review shows the exact `UPDATE` | |
| 7.1 s | Applied: 1 row, 4 ms | "History recorded" |

**2. Explorer.** "Your data, and what it means. Tables, queries, migrations and servers in one window." Each tab has a sentence, three facts, a link to its feature page and a panel.

**3. Engines.** "Open what Stacks opens." A card each for SQLite, MySQL and MariaDB, PostgreSQL, SingleStore, Vitess, Turso, DynamoDB and Redis. The status label comes from the test results in section 8, for example "Tested on a live server" or "Tested on an emulator".

**4. Workflow.** "From a cell to a migration." Open the project, follow a relation, edit through the model, change a column, review the migration, check production read-only.

**5. Platforms and price.** Each platform shows its real state (Available, Beta). Prices come from `app/Billing/plans.ts`. Until checkout opens, the paid cards say so and take no money.

**6. Pillars.** Review before write, read-only production, masked columns, exact values, no tab limits, keychain passwords, your own AI key, MCP server.

**7. Close.** Questions: what is free, do I need Stacks, which databases, where are passwords kept, does AI see my data, can I move from TablePlus. Beside them: Download and links to each comparison.

### 13.3 Other pages

| Page | Contents |
|---|---|
| `/features`, `/features/[feature]` | Families: Browse, Edit, Query, Stacks, Servers and safety, AI. Each page: headline, real screenshot, sections, exact limits, related features |
| `/stacks` | The main argument for Stacks users: section 10 shown with a real project |
| `/engines`, `/engines/[engine]` | What works, what doesn't, how it was tested |
| `/use-cases`, `/use-cases/[useCase]` | Stacks developers, solo developers, agencies, support staff on read-only, moving off phpMyAdmin |
| `/compare`, `/compare/[competitor]` | TablePlus, DataGrip, DBeaver, Beekeeper Studio. "Choose them if" comes first and is true; every row has a source and a checked date |
| `/pricing`, `/download`, `/changelog`, `/docs`, `/support`, `/account` | Download lists all three systems with version, size and checksum |

- **Header:** Features, Engines, Compare (menus), Stacks, Pricing, Docs, theme switch, **Download**. An "Account" link that doesn't depend on being signed in keeps pages cacheable.
- **Footer:** Product, Engines, Compare, Resources, and "Built on Stacks".
- These pages use the calmer inner layout of projectshq.org: breadcrumb, large headline, one summary, then a framed screenshot.

### 13.4 Files

```
resources/views/       index  stacks  pricing  download  changelog  support
                       features/  engines/  use-cases/  compare/  (index + [slug])
resources/views/layouts/site.stx
resources/components/site/   SiteHeader  SiteFooter  SiteCta  ProductShot  PageHeading
resources/data/        home  home-css  features  engines  useCases  competitors  screens  structuredData
```

A page's entry in `resources/data` feeds its page, menu, footer, sitemap and links. The site's CSS applies only where `.home-bento` or `body.site` exists, so it can't reach the app screens.

### 13.5 Rules

- **No script in the home page itself.** Tabs and steps are radio buttons, Pause is a checkbox, questions are `<details>`. Only the header has a small script, for its menus and theme switch.
- Code is highlighted on the server and revealed with `clip-path`. Text never fades, so contrast holds mid-animation.
- **Reduced motion** shows the finished story at once and hides Pause.
- Window lines stay within 44 characters and model lines within 28. BugHQ's live page shows why: a phone badge covers text, and a code line runs past its box.
- **Only released features.** Every command, message and SQL line shown must match the product, and a test checks what it can against the code.
- Screenshots are taken from the real app on the demo project, light and dark, labelled "Sample data".
- Title, description and canonical address come from `useSeoMeta` on each page. Structured data covers the app and the questions, from the same lists as the page. Each page has a share image.
- No invented customers, quotes, ratings or numbers.

## 14. Work in other repos

This is the known list, not a limit: whatever else turns up is handled the same way. Each item lands with tests, is pushed to that repo's `origin/main`, and is released before QueryBird uses it. The steps are in section 17.

| Repo | Change | Needed by |
|---|---|---|
| **stx** DataGrid | Phase 1: sorting, filtering and paging handled by the host, pinned and reordered columns, cell ranges, cell display kinds (null, masked, link). Phase 2: cell editing, changed, new and deleted marks. Today it is read-only and sorts only the rows it holds. The largest single item | 1-2 |
| **stx** shell | `AppShell`: sidebar, floating card and top bar in the Studio measurements, so later apps don't copy them again as Postline did. The admin panel itself is not changed | 1 |
| **stx** sidebar | `SidebarTree`: live, virtualized rows in the same markup. Today's `Sidebar` draws a fixed list on the server, which can't hold a changing list of thousands of tables. Also a drag handle for its width | 1 |
| **stx** tabs, palette | Closable, reorderable, overflowing tabs; palette with groups and results that arrive later | 1 |
| **bun-query-builder** | Catalog reader taking an explicit connection (today's is tied to the global one and Postgres's `public` schema); shared read/write SQL check, from `validateReadOnlySql` and TinkerBelle's guard; PartiQL | 1, 4 |
| **stacks** commands | New `db:connections --json`, `model:list --json --full` (rules, enums, states, relations, masking), `db:open`. Add `--json` to `migrate --diff`, `generate:migrations`, `queue:failed`, `seed`, `db:backups` | 3 |
| **stacks** fix | `model:show` guesses `orderitems` for `OrderItem` instead of `order_items` (`stacksjs/stacks: storage/framework/core/buddy/src/commands/model.ts:275`) | 3 |
| **stacks** desktop | Move TinkerBelle's SSH validation, server list and cross-platform secret store in; content security policy and `assets/` in the default desktop build; pass on the `keepRunning` setting, which is declared but not used | 1, 3 |
| **stacks** licensing | Renewal (calls the existing `extendLicense`), Standard to Lifetime upgrade, seat purchase linked to a team, device list route, reminder job | 5 |
| **stx** components | Shared bento stylesheet and code highlighters that take a brand palette. BugHQ, ProjectsHQ, MapsHQ and others each hold a copy today; QueryBird would be one more. The existing sites are not changed | 6 |
| **craft** windows | Send menu picks and "open settings" to the focused window. On macOS they reach only the first window today, so Close Tab would act on the wrong one | 1 |
| **craft** links | Deep links and file opening on macOS: the compiled app doesn't receive them today. Needed for `querybird://` and double-clicking a `.sqlite` file | 3 |

`db:connections` prints a password only when asked explicitly. QueryBird reads it through a pipe and never logs it.

**Noticed while reading:** TinkerBelle has `enabled: false` in `config/commerce.ts`, so its license tables may be missing when its checkout opens. Its checkout is closed, so nothing is broken now. Its Settings window may also fail to sign in on macOS, because it doesn't pass persistent storage. Both need checking there separately.

## 15. Phases

### Phase 0. Scaffold and settle the risks
1. Free disk space.
2. `buddy new querybird --provider hetzner`.
3. Set the name to `QueryBird` everywhere (the scaffold will write `Querybird`), and add `config/address.ts`, `config/desktop.ts` and the two-schema setup.
4. Save this plan as `docs/plan.md`, add the standing rules to `AGENTS.md`, and commit locally.
5. Prove, with small throwaway tests:

| Question | If it fails |
|---|---|
| Compiled app with one model, action and migration on Mac, Windows and Linux | Fix in the framework first |
| Bun `SQL` over TLS to MySQL and PostgreSQL from the compiled app | Stop and rethink the runtime |
| Exact values for big integers, decimals, dates | Ask the server for text |
| Cancel really stops the query on the server, per engine | Close the connection instead |
| Workers inside the compiled app | Child processes |
| Grid stays smooth with 100,000 rows in the real Craft window | Fix in stx before Phase 1 |
| Second window shares the session on all three systems | Hand each window its own one-time token |
| Cmd+W, Cmd+R and Cmd+Z reach the right place from the grid, editor and menu | Fix in Craft |
| Closing the last window: Mac keeps running, Windows and Linux quit | Set the flag per platform |
| Stores load in both the dev server and the packaged build | Import them explicitly, as the admin panel does |

6. Build the empty shell (12.1 to 12.4) with sample data and show it to you beside the admin panel, light and dark, before any feature goes into it.

**Done when** the shell opens, you have seen it, and every row has a written answer.

### Phase 1. Browse and query: SQLite, MySQL, PostgreSQL
Models: ConnectionGroup, Connection, CatalogSnapshot, Workspace, WorkspaceTab, TableView, QueryFolder, SavedQuery, QueryRun. Grid, filters, editor, completion, cancel, history, Cmd+P, export.
UI order: shell and stores, connections and form, sidebar tree, tabs, read-only grid, inspector, query tab, palette, menu, settings.
**Done when** you can use it for a day on a real project without opening TablePlus.

### Phase 2. Edit safely
Models: ChangeSet, ChangeOperation, Transfer. Staged editing, review, undo, modes, structure editor, import, plan view, processes, users.
**Done when** every rule in section 9 has a test that tries to break it on all three engines.

### Phase 3. Stacks integration
Models: StacksProject, SshProfile. Everything in section 10, upstream commands first.
**Done when**, on a real project: open it, follow a relation, edit through the model and see validation refuse a bad value, change a column through a migration, and reach production read-only.

### Phase 4. Remaining engines
SingleStore, Vitess, Turso, DynamoDB, Redis, MariaDB.
**Done when** each passes the shared suite on a live server. One tested only on an emulator is labelled that way.

### Phase 5. Pro, AI, MCP
Models: AssistantThread, AssistantMessage, McpToken, and the website's licensing set. Licensing, assistant with your own key (Anthropic, OpenAI, Bedrock or local Ollama), MCP server (off by default), diagram, settings, signed updates.
**Done when** a test purchase unlocks the app, a renewal extends it, and a refund locks it.

### Phase 6. Website and launch
- Build section 13 in this order: logo and colors, shared data, home page, inner pages, screenshots, share images. You see the home page beside bughq.org and projectshq.org before the rest is built.
- **Brand:** a bird built from the two wing shapes of the Stacks S (`stacksjs/stacks: public/images/logos/logo-mini.svg`) in Stacks blue `#1747C9`, readable at 16 px. Three versions for you to choose from.
- Tenant on the Stacks box: slug `querybird`, SQLite in `/var/lib/querybird`, ports picked from what is free there.

**Done when** the site passes its checks in section 16, and each installer has been used on a real machine of its platform.

## 16. Verification

- **Engine suite:** one shared set of tests (types, paging, edits, conflicts, cancel, read-only) against live engines. CI runs the full matrix; a developer machine runs one engine at a time.
- **Exact values:** write and read back 64-bit integers, long decimals, time zones, binary, emoji, nulls.
- **Safety:** try to write through a read-only connection from the grid, editor, import, AI, MCP and model code. Where the engine supports read-only sessions, the database itself must refuse.
- **Models:** factories for every model; upgrade tests from each released schema; a test that the desktop schema contains no website tables.
- **Stacks integration:** a fixture project using every trait, relation type, cast and state, plus one on an older Stacks.
- **Licensing:** Stripe test mode: buy, activate, third device refused, renew, refund, offline.
- **Interface:** a development-only gallery page shows every component in every state from 12.8. Check it in light and dark, at 960, 1200 and 1600 px, with 1 and 5,000 tables, long names and right-to-left text.
- **Family likeness:** compare the shell side by side with the running admin panel. A test asserts the colors equal `STUDIO_THEME`.
- **Marketing site:** view it beside bughq.org and projectshq.org at 390, 768, 1280, 1440 and 1920 px, light and dark. Nothing clipped or overlapping, no sideways scroll, no console errors. Every tab, step, question and Pause works by keyboard. Lighthouse targets: 100 for accessibility, best practices and SEO, at least 95 for performance on mobile.
- **Marketing tests:** adapt ProjectsHQ's `marketing-rex-layout.test.ts`: story order, line lengths, matching ids, reduced motion, no script, no dead links, no em dashes. Add: prices equal `plans.ts`, and engine statuses equal the engine suite's results.
- **Keyboard:** complete connect, browse, edit, review and apply without a mouse. A test fails if two commands share a key or a key is handled by both menu and page.
- **Window behavior:** hidden sidebar, fullscreen, inactive window, two monitors, theme switch while open, two windows on one connection. On each system, not only the Mac.
- **Untrusted values:** a table full of HTML and script text must show as plain text everywhere, including the inspector, history and exports.
- **Speed targets in the real window:** usable in 1 s, first page of a 100,000-row table under 200 ms locally, no dropped scrolling.
- **By hand each phase:** drive the running app, then a packaged build. TinkerBelle's packaged builds broke in ways the dev version never showed.
- **Before each commit:** `./buddy lint`, `./buddy typecheck`, `./buddy test`. Before a release: `./buddy security:scan --fail-on high`.

## 17. Standing rules for any agent on this project

**Improve the source. Standing permission from Chris, in every phase and every one of his own repos:** when QueryBird needs something from Stacks, stx, Craft, bun-query-builder or any other dependency he owns, fix or build it there, push it to `origin/main` as him, and run `bun run release:*` when a release is needed. Don't stop to ask, and don't end on a branch or a pull request.

Never do these in QueryBird instead: patch `node_modules`, `pantry` or `storage/framework`, vendor a copy, pin an old version, or add a type shim or a local workaround.

| Dependency | Repo | Release |
|---|---|---|
| Stacks framework, buddy, defaults | `stacks` | `bun run release:patch` |
| stx, components, `@stacksjs/desktop` | `stx` | `bun run release:patch`, after its format check, preflight and Chrome CI |
| Craft | `craft` | `bun run release:patch` |
| bun-query-builder, bun-router, ts-css, ts-cloud, ts-syntax-highlighter | `<name>` | `bun run release:patch` |
| Anything else | Its repo  | The `release:*` script in its `package.json` |

For each change:
1. **Start clean.** `git fetch`, then work in a temporary worktree from `origin/main`. Leave uncommitted work and other branches untouched.
2. **Read that repo's `AGENTS.md`**, fix the cause, and add a test that failed before.
3. **Run its checks:** lint, typecheck, tests, build.
4. **Commit as Chris**, small conventional commits, no co-author lines. Check `git config user.email` first.
5. **Push to `origin/main`:** rebase, then a normal fast-forward push. Never force-push. In Stacks this also deploys stacksjs.com once CI passes.
6. **Wait for green CI, then release.** The release is refused if CI is red. Patch is the default; use minor when something is added that needs it. Major versions and any 1.0 need Chris's approval.
7. **Release in order:** the dependency first, then what uses it. For example stx, then Stacks, then QueryBird.
8. **Confirm it is really published,** update QueryBird's version range, install, and read the installed version. Then test the original problem in QueryBird.
9. **Remove the worktree.**

**Memory:** one heavy build at a time, one database engine at a time, always stop what was started.
**QueryBird's own commits:** the same rules, straight to `origin/main` once its GitHub repo exists; local commits until then.
**Where these rules live:** the project's `AGENTS.md`, so every later session sees them.
**Text:** no em dashes in anything a user sees.

## 18. What needs you

| When | What |
|---|---|
| Before Phase 5 | Renewal price for another year of updates. My suggestion is $19 |
| Phase 4 | Test accounts for hosted Turso, SingleStore and AWS, if the site should claim those |
| Phase 6 | Pick the logo. Look at the home page before the inner pages are built. Someone to run the Windows and Linux installers. Decide on a Windows signing certificate; without one, Windows shows a warning |
| Separate go-ahead each time | Creating QueryBird's public GitHub repo, first deploy to querybird.org, each public QueryBird release, opening checkout. Pushes and patch or minor releases of the dependencies don't need one (section 17) |

**On approval** I start Phase 0 and stop at its end to show you the shell and the answers before building further.
