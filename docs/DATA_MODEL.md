# Data model: one source of truth

Every piece of client data lives in exactly one column, and every indicator is computed
in exactly one place, the database. Screens and reports only render those values.
The audit that led here is in [DATA_AUDIT.md](DATA_AUDIT.md).

## 1. Where each piece of data lives

| Data                                         | Single home                                                            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stage / phase                                | `clients.phase`                                                        | 7 delivery stages + `Paused`. Moves on its own when the current stage's requirements are all Approved (section 13)                                                                                                                                                                                                                                                                                                                                           |
| Onboarding start                             | `clients.onboarding_started_at`                                        | Written only by trigger (section 14.1); drives "new clients"                                                                                                                                                                                                                                                                                                                                                                                                 |
| Entry into the current stage                 | `clients.stage_entered_at`                                             | Since `0016`. Written only by trigger `trg_03_stage_entered_at`: `now()` on insert and on every `phase` change (manual or auto-advance). Bookkeeping field: never moves `last_update`, never logged; API users cannot write it. Backfill rule in `private.derive_stage_entered_at()`: last logged phase change into the current phase, else start of the latest unbroken run of daily snapshots in that phase (never before `created_at`), else `created_at` |
| Expected launch date / launch date           | `clients.expected_launch_date`, `clients.launched_on`                  | Since `0024` (section 18). Calendar dates. `launched_on` is set by trigger on the first move from Go live to Optimize or Scale; both editable by media buyers and above                                                                                                                                                                                                                                                                                      |
| Status                                       | `clients.status_id` → `client_statuses`                                | Name, color and behavior come from the catalog. The legacy `clients.status` mirror was dropped in `0004`.                                                                                                                                                                                                                                                                                                                                                    |
| Client Partner                               | `clients.client_partner_id` → `client_partners`                        | Admin-managed list (section 9). `assigned_am_id` is the internal owner for access control, never shown as CP                                                                                                                                                                                                                                                                                                                                                 |
| Niche                                        | `clients.niche_id` → `niches`                                          | Admin-managed list (section 9)                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Close model                                  | `clients.close_model_id` → `close_models`                              | Admin-managed list (section 12). Old `clients.close_model` enum is deprecated, not synced                                                                                                                                                                                                                                                                                                                                                                    |
| CRM                                          | `clients.crm_id` → `crms`                                              | Admin-managed list (section 12). Old `clients.crm` text is deprecated, not synced                                                                                                                                                                                                                                                                                                                                                                            |
| Next step, missing from client, links, notes | `clients.*`                                                            |                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Stage requirements (assets)                  | `stage_requirements` (catalog) + `client_requirements` (per client)    | `status`, `link`, `notes` per client and requirement (section 13). `client_assets` is deprecated since `0014`                                                                                                                                                                                                                                                                                                                                                |
| Last update                                  | `clients.last_update`                                                  | Written only by triggers (section 4)                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Performance                                  | `performance_reports`, `performance_report_campaigns`, `ad_test_runs`  | Ratios are generated columns                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Ad tests                                     | `ad_tests` (reusable idea) + `ad_test_runs` (one execution per client) | Since `0017` (section 15). A test has at most one open run; runs reference `clients`, never copy client data                                                                                                                                                                                                                                                                                                                                                 |
| History                                      | `activity_events`                                                      | Immutable, written only by triggers/RPCs                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Pipeline state per day                       | `client_daily_snapshots`                                               | Written only by triggers (section 10)                                                                                                                                                                                                                                                                                                                                                                                                                        |

## 2. Canonical rules (all in `public.client_overview`)

`client_overview` (migration `0002`, `security_invoker`, so RLS applies) has one row per
client with the client's own columns plus every derived indicator. All screens read it:
Overview, Pipeline, Clients list, client page, Assets grid counts, Reports rows, the
action queue and `am_operation_overview`.

| Rule                       | Column(s)                                                              | Definition                                                                                                                                                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage n/7                  | `stage_number`, `stage_total`, `stage_pct`                             | Position of `phase` in the 7 stages; `NULL` when phase is `Paused`. `stage_pct = round(n × 100 / 7)`                                                                                                                                                                                         |
| Requirements approved      | `assets_done`, `assets_total`, `assets_pct`                            | Since `0014`: `client_requirements` of **active** requirements, all stages. Count with status `Approved` / count of rows (9 at launch); `assets_pct = round(done × 100 / total)`. Also `assets_sent`, `assets_not_approved`, `assets_in_progress`, `assets_not_started`, `last_asset_update` |
| VSL recorded               | `vsl_recorded`                                                         | The requirement with `legacy_asset = 'vsl_recorded'` is `Approved`; `false` once that requirement is archived                                                                                                                                                                                |
| Current stage requirements | `stage_requirements_total`, `stage_requirements_done`                  | Active requirements of the client's current `phase` / how many are `Approved`. `0`/`0` when `Paused` or the stage has none (section 13)                                                                                                                                                      |
| Paused                     | `is_paused`                                                            | `phase = 'Paused'` **or** status behavior `Paused`                                                                                                                                                                                                                                           |
| Churned                    | `is_churned`                                                           | Status behavior `Churn`                                                                                                                                                                                                                                                                      |
| Inactive                   | `is_inactive`                                                          | `is_paused OR is_churned`. Inactive clients are excluded from every indicator, attention list and total                                                                                                                                                                                      |
| In pipeline                | `in_pipeline`, `pipeline_column`                                       | Not churned. Column = `Paused` when paused, otherwise the phase; `NULL` when churned                                                                                                                                                                                                         |
| Ads live                   | `ads_live`                                                             | `stage_number ≥ 5` (Go live, Optimize, Scale) and not inactive                                                                                                                                                                                                                               |
| Building                   | `is_building`                                                          | In pipeline, not paused, not ads live (stages 1–4)                                                                                                                                                                                                                                           |
| Days since update          | `days_since_update`                                                    | Business-calendar days between today and `last_update` (section 3)                                                                                                                                                                                                                           |
| Days in stage              | `stage_entered_at`, `days_in_stage`                                    | Since `0016`. Business-calendar days between today and `clients.stage_entered_at` (same calendar as `days_since_update`, section 3). `0` on the day of a move. Counts the `Paused` "stage" too                                                                                               |
| Stalled                    | `is_stalled`                                                           | Not inactive and `days_since_update ≥ 7` (`private.stall_days()`)                                                                                                                                                                                                                            |
| Needs attention            | `attention_reasons`, `needs_attention`                                 | **Disabled since `0013` (backlog C9)**: `attention_reasons` is always an empty `text[]` and `needs_attention` always `false`. Previous rule below                                                                                                                                            |
| Risk score                 | `risk_score`                                                           | **Disabled since `0013` (backlog C9)**: always `0`. Previous rule below                                                                                                                                                                                                                      |
| Launch status              | `expected_launch_date`, `launched_on`, `launch_status`, `days_overdue` | Since `0024` (section 18): `launched` / `overdue` / `on_track` / `no_date`, computed on read with the business calendar. `days_overdue` > 0 only when overdue, else `0`                                                                                                                      |
| Month to date              | `mtd_*`                                                                | From `client_performance_month_to_date` (section 3)                                                                                                                                                                                                                                          |

Portfolio totals: `public.portfolio_performance_month_to_date` sums `client_overview.mtd_*`
over active clients (`NOT is_inactive`) and computes blended CTR, CPC, CPL and cost per
booked call from the sums.

### Needs attention: disabled since `0013`

Decision of 2026-11-30: Needs attention is off until the logic is redesigned (backlog C9).
`0013_needs_attention_off.sql` keeps the columns with the same names, types and positions,
so nothing that reads them breaks, but they no longer carry a signal:

- `attention_reasons` = `'{}'::text[]`, `needs_attention` = `false`, `risk_score` = `0`.
- `am_operation_overview.clients_missing_info` and `clients_no_report` count reasons, so
  they are now always `0`.
- Not disabled: `is_stalled` is still computed (rule above) and
  `am_operation_overview.clients_stale` still counts it. Only its use as a reason is off.
- `clients.next_step`, `clients.missing_from_client` and `clients.notes` are still stored,
  exposed by `client_overview`, written by `import_clients` and logged in history; they just
  no longer feed any rule.

Previous behaviour (`0002` to `0012`), kept as the starting point for the redesign:

- **Needs attention** (`attention_reasons`, `needs_attention`): ordered reason keys, empty
  for inactive clients: `not_approved` (an asset is Not approved), `waiting_on_client`
  (missing from client is filled), `onboarding_incomplete` (form = Missing Info),
  `no_report` (ads live and no report this month), `no_next_step` (next step empty),
  `next_step_waiting` (next step mentions wait/waiting/awaiting/pending/blocked/chase/follow
  up), `stalled`. `needs_attention = cardinality(attention_reasons) > 0`.
- **Risk score** (`risk_score`): weights of the same reasons: 2 per not-approved asset,
  waiting on client 2, onboarding 1, no report 2, no next step 1, next step waiting 1,
  stalled 2. Used only to sort the action queue.
- The app mapped reason keys to labels in `src/features/portfolio/client-overview.ts`
  (`attentionReasonLabel`); it never decided whether a reason applied.

## 3. Metrics, periods, dates

- **CTR** = clicks × 100 / impressions; **CPC** = spend / clicks; **CPL** = spend / leads;
  **cost per booked call** (cost per booking) = spend / booked calls. Since `0008`:
  **connect rate** = page views × 100 / clicks (percent, like CTR); **cost per sale** =
  spend / sales; **ROAS** = revenue / spend (ratio, 3.25 = 3.25x). Since `0009`: **opt-in
  rate** = leads × 100 / page views, **booking rate** = booked calls × 100 / leads, **close
  rate** = sales × 100 / booked calls (all percent). Rounded to 2 decimals,
  `NULL` when the denominator is 0 or a value is missing. Stored as generated columns on
  `performance_reports` and `performance_report_campaigns` (`ad_test_runs` has CTR, CPC, CPL,
  cost per booked call, cost per sale and ROAS since `0017`);
  recomputed from summed totals in the month-to-date views and the period RPCs (section 10). `calculateReportMetrics` in `report-form.ts` mirrors the formula only
  to preview an unsaved form (pinned by `test:business-calendar`).
- **Report period**: a report covers `period`..`period_end` (calendar dates, inclusive).
  **Month to date** = first day of the business month through business today. Each day
  counts once and the most specific report wins; since `0015` the rule is applied field by
  field and a report puts its remainder (not its average) on the days it owns. The precise
  rule is in section 14.2. **Previous window** = the same number of days at the start
  of the previous month. Ownership lives in `private.report_day_owners(from, to, client_ids)`
  and the value of each day in `private.report_day_values(from, to, client_ids)` (`0015`),
  used by the month-to-date views and every period RPC. Since `0031` a day Meta imported uses
  Meta's numbers (section 20).
- **Timestamps** are `timestamptz` in the database and shown in the viewer's local time
  (`formatDateTime`). Date-only values (`period`, ad-test dates) are calendar dates and are
  shown without timezone shifts (`formatDate`).
- **Business calendar**: calendar-day rules ("today", month to date, days since update,
  stalled) use one timezone, `America/New_York`: `private.app_time_zone()` /
  `private.business_today()` in SQL and `BUSINESS_TIME_ZONE` / `businessDate()` in
  `src/lib/business-calendar.ts` (the report form's default date).

## 4. Last update and history (migration `0003`)

- `clients.last_update` moves to `now()` whenever any client column changes (everything
  except `id`, `created_at`, `updated_at`, `last_update` and the legacy `status` mirror) and
  whenever one of its assets changes `status`, `link` or `notes`. Since `0018` it also moves
  when an ad test run for the client starts or changes status, and since `0019` when its
  results change (section 15).
- Every change is logged to `activity_events` with the actor (`auth.uid()`), the client and
  the old → new values:
  - `client.created` {name, business, phase, status_id, status_name}
  - `client.updated` {changes: {field: {from, to}}}; status changes add `from_label`/`to_label`;
    since `0024` `expected_launch_date` and `launched_on` changes add `from_label`/`to_label` in US
    format (`Jan 5, 2027`, `null` when cleared), and `client.created` carries
    `expected_launch_date` + `expected_launch_date_label` (and `launched_on` + `launched_on_label`)
    when set
  - `client.deleted` {name, business}
  - since `0023`, every event written during a Claude connector request (an OAuth access token,
    so the JWT has a `client_id` claim) also carries `source: 'claude_connector'` and
    `oauth_client_id` in its payload (section 17). Web app events have no `source` key.
  - `asset.updated` {asset, changes: {status|link|notes: {from, to}}} (written only by the deprecated `client_assets`)
  - `requirement.updated` {requirement_id, requirement, stage, legacy_asset, changes: {status|link|notes: {from, to}}} (since `0014`)
  - an automatic stage move is a `client.updated` with `changes.phase` plus `automatic: true` and
    `trigger: {requirement_id, requirement, stage}` (since `0014`)
  - assignment events (`client.assigned`, `client.reassigned`, `client.unassigned`) are
    unchanged and still drive notifications. `client.phase_changed` is no longer written
    (phase is part of `client.updated`); old rows still render.
    Text values longer than 400 characters are shortened in the log.
- The client Activity tab shows all of these (`assignment-history.ts`).

## 5. Freshness across screens

- **One key factory**: `src/features/query-keys.ts` (`queryKeys`), one root per domain.
  `client_overview` is cached once under `portfolio/overview` (list) and
  `portfolio/client/:id` (client page); `useClientsData`, `useClientOverview`, `useClient`
  and `useClientOverviewRow` share those entries.
- **One invalidation map**: `INVALIDATION_MAP` lists, per data source (`clients`,
  `client_assets`, `ad_tests`, `performance_reports`, `client_statuses`, `client_partners`,
  `niches`, `team`), every cache
  root that shows that data. Every write calls `invalidateAfterWrite(queryClient, source)`
  from `src/features/data-sync.ts`. `test:query-keys` checks that an asset change reaches the
  Overview/Pipeline/list/grid, the client page, its Activity and Assets tabs.
- **Realtime**: `useRealtimeSync()` (mounted in the authenticated layout) subscribes to
  Supabase `postgres_changes` on `clients`, `client_assets`, `ad_tests`,
  `performance_reports`, `client_statuses`, `client_partners` and `niches` (all in the
  `supabase_realtime` publication; `ad_test_runs` joined it in `0017`)
  and applies the same invalidation map, batched over 250 ms. RLS decides which rows each
  subscriber receives, so other tabs and other users refresh without a reload.

## 6. Tests

- Unit (Node, `npm run test:*`): `test:overview`, `test:account-operations` (screens read the
  view's flags), `test:query-keys` (invalidation coverage), `test:business-calendar`
  (timezone and metric formula), `test:assignment-history` (change events), plus the
  existing suites.
- Database rules: `supabase/tests/client_overview_rules.sql` checks every rule above on
  throwaway clients; `supabase/tests/e2e_asset_status_propagation.sql` changes an asset
  status and verifies `client_overview`, the compatibility views, `am_operation_overview`,
  `last_update` and `activity_events`. Both run in a transaction that always rolls back.
- Access: `supabase/tests/viewer_read_only.sql` (section 8) creates throwaway auth users,
  checks the viewer and foreign-domain rules and the auth hook, and always rolls back.
- Profile and client transfer: `supabase/tests/client_transfer.sql` (section 11) checks own-profile
  editing, the avatars bucket, `transfer_clients` and split offboarding on throwaway users and
  clients, and always rolls back.
- Close model and CRM lists: `supabase/tests/close_model_crm_lists.sql` (section 12) checks the
  seeds, manager create/rename/import/reorder/archive, viewer read-only, the archived-entry rule,
  history labels, the `client_overview` names and `import_clients`, and always rolls back.
- Stage requirements: `supabase/tests/stage_requirements.sql` (section 13) checks the seeds and
  mapping, backfill parity, viewer read-only, manager add/rename/import/reorder/archive/restore,
  row creation for new requirements and new clients, archived rows out of the counts,
  auto-advance (and when it must not happen), history, snapshots and the `client_assets` mirror,
  and always rolls back. It first resets the requirement list to the 9 seeds of `0014` inside
  the transaction (every active requirement archived, the 9 legacy rows restored with their
  seeded name and order), so it does not depend on what admins add in Settings;
  `client_overview_rules.sql` and `e2e_asset_status_propagation.sql` use the same fixture.
- Management dashboard and overlapping reports: `supabase/tests/management_dashboard.sql`
  (section 14) checks the `onboarding_started_at` trigger, the overlap rule (week inside month,
  three levels, partial overlap, same span rejected, same length shifted, gaps, a week without
  revenue), the dashboard math, filters, comparison, client counts, AM / viewer scope, and
  always rolls back.
- Ad tests and runs: `supabase/tests/ad_test_runs.sql` (section 15) checks one open run per
  test, finish and restart with history kept, the reopen rule, `finished_at`, ratios, the
  client-profile RPC, archive/delete rules, history events, `ad_test_overview`,
  `client_overview` counts and RLS for manager, account manager and viewer, and always rolls back.
- Roles and access: `supabase/tests/roles_access.sql` (section 16) checks the legacy role
  mapping, `link_client_partner`, the Client Partner sync, reads and aggregates per role (admin,
  manager, viewer, media buyer, linked and unlinked Client Partner), allowed and denied writes per
  role, admin-only Settings and Team & access, and that real admins and managers still read and
  write every client. Always rolls back.
- Client launch date: `supabase/tests/launch_date.sql` (section 18) checks every launch status,
  the automatic launch date (manual stage move and auto-advance, set once, kept after a demotion,
  not set by Go live to Paused), the write rules per role (Client Partner on create only, media
  buyer and manager change, Client Partner and viewer refused), date validation (a future launch
  date is accepted and counts as launched), history events
  with labels and connector source, and the Overdue bell view per caller. Always rolls back.
- Requirements by close model: `supabase/tests/requirements_by_close_model.sql` (section 19)
  checks `requirement_applies`, the scoped view, the `client_overview` counts, auto-advance with
  hidden requirements (hidden ones never block, approving a hidden one never advances, a phase
  with zero applicable requirements never advances), that tag and close model changes never move
  a client, both RPCs (permissions, errors, archived tags), `close_model_checklists` and the
  close model rule on insert, update and `import_clients`. Always rolls back. Since `0027` every
  test inserts its clients with a close model, and the three fixtures that reset the requirement
  list also delete every close model tag, so the DB tests need `0027` applied.
- Meta numbers: `supabase/tests/meta_insights.sql` (section 20) checks reads per role, no API
  writes, that `replace_meta_insights` is idempotent and refuses rows outside the period, and the
  imported days (days without ads, the open day, nothing recorded by a refused call). Always rolls
  back. `npm run test:meta` checks the Meta client and the sync with a fake network and store.

- Meta in the results: `supabase/tests/meta_results.sql` (section 20) checks the rule per day (campaign
  sum, days without ads, events never sent, open day), the remainder of longer typed reports, report
  counts, the chosen events, day sources, every connection state, a changed account, another
  currency, reads per role and who may choose events. Always rolls back.

## 7. `0004` (applied 23/11)

`drizzle/migrations/0004_drop_status_duplicate.sql` dropped `clients.status`, the trigger that
mirrored it and the compatibility views `client_progress` / `client_risk_overview`. The status
lives only in `clients.status_id`. `import_clients` still accepts a `status` behavior per row
and maps it to that behavior's default catalog status.

## 8. Sign-in and roles (migrations `0005`, `0006`)

**Who can sign in.** Only `@mediascaling.com` accounts (case-insensitive), by any method
(Google, e-mail, invite). The rule lives in one function, `private.is_allowed_email(email)`,
and is enforced twice:

1. `public.hook_before_user_created(event jsonb)`, the Supabase Auth Hook "Before User
   Created", returns `{"error": {"http_code": 403, ...}}` for any other e-mail, so the auth
   user is never created. Executable only by `supabase_auth_admin`. It must be enabled in the
   dashboard: Auth → Hooks → Before User Created → Postgres function
   `public.hook_before_user_created`.
2. Defense in depth: `private.handle_new_user()` creates the profile with
   `is_active = is_allowed_email(email)`. Every policy and RPC requires an active profile, so
   an account from another domain (if the hook were ever off) reads and writes nothing.
   `reactivate_team_member` refuses such accounts.

**New profiles.** Role `viewer` (also the column default); the very first profile ever is
still `admin`. Name = Google `full_name`, then `name`, then the e-mail's local part. The
team-invite server function still sets invited people to `account_manager` explicitly.

**Roles** (`public.user_role`): superseded by section 16 (migrations `0020`, `0021`). The table
below is the rule set before `0021`, kept for history.

| Role              | Reads                          | Writes                                                                          |
| ----------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| `admin`           | everything                     | everything, plus `set_user_role`                                                |
| `manager`         | everything                     | everything except role changes                                                  |
| `account_manager` | own clients (`assigned_am_id`) | own clients, their assets, ad tests and reports                                 |
| `tech`            | own clients (none in practice) | same rules as account_manager; cannot own clients                               |
| `viewer`          | every client, like a manager   | nothing; only its own profile (section 11) and its own notifications' `read_at` |

Helpers (all `private`, `SECURITY DEFINER`): `can_read_all()` (active admin, manager or viewer),
`can_write()` (active and not viewer), `accessible_client_ids()` (read scope),
`writable_client_ids()` / `writable_report_ids()` (write scope). Write policies on `clients`
(insert, update), `client_assets` (update), `ad_test_runs` (since `0017`; `ad_tests` is a shared
library, section 15), `performance_reports` and
`performance_report_campaigns` (insert, update, delete) use the write scope; `clients` delete,
`client_statuses`, `operational_groups` and memberships stay manager-only. `import_clients`
rejects viewers and never assigns a client to a viewer or tech; `set_user_role` refuses to
make someone a viewer while they own clients; `reactivate_team_member` restores people as
`viewer`. `am_operation_overview` is readable by viewers.

**For the app.** Read `profiles.role` for the signed-in user (`role = 'viewer'` → hide every
edit control). `canAccess(role, capability)` in `src/features/management/access-control.ts`
has a `viewer` entry; the database blocks writes regardless of what the UI shows.

## 9. Client Partner and niche lists (migration `0007`)

**Canonical columns.** `clients.client_partner_id` → `public.client_partners` and
`clients.niche_id` → `public.niches`. Both lists have `name` (unique case-insensitively among
non-archived rows; stored trimmed with single spaces), `sort_order`, `archived_at`,
`created_at`, `updated_at`. `niches.legacy_value` maps a niche to the old `client_niche` enum
(internal; not editable).

**Who can change them.** Every active user (viewers too) reads; only admins and managers
(`private.is_manager()`, the same rule as `client_statuses` and the `process.manage`
capability) insert, rename, reorder and archive. Nothing is deleted: an archived entry stays on
the clients that already have it but cannot be newly assigned. RPCs (managers only):
`import_client_partners(names text[])` / `import_niches(names text[])` upsert a pasted list
by case-insensitive name and restore archived matches (outcome `created`, `restored`,
`existing`); `reorder_client_partners(ids uuid[])` / `reorder_niches(ids uuid[])` set
`sort_order` 10, 20, 30... in the given order.

**Reads.** `client_overview.client_partner` and `operational_group_portfolio.client_partner`
now come from `client_partners.name`; `client_overview` adds `client_partner_id`, `niche_id`
and `niche_name`; `am_operation_overview` adds `client_partner_ids`. `client_overview.niche`
keeps its enum type and is the deprecated mirror; new code shows `niche_name`.

**Deprecated mirrors.** `clients.client_partner` (text) and `clients.niche` (enum) stay only
for the published app and are kept in sync by `trg_01_sync_client_lookups`:

- writing an id sets the mirror (`client_partner` = CP name; `niche` = `legacy_value`, `NULL`
  for a niche created after `0007`);
- writing only a mirror (published client form, old import payload) resolves it to the id;
  an unknown or archived name is rejected with the list of valid options;
- renaming a CP rewrites `clients.client_partner`; renaming a niche needs no rewrite.

The mirrors are bookkeeping fields: they never move `last_update` or write history on their
own. History records `client_partner_id` / `niche_id` with `from_label` / `to_label`, like
`status_id`. The CSV import resolves names to ids and rejects unknown or archived names
(`src/lib/client-import.ts`).

**Dropping the mirrors (`0010`, written; apply only after the deployed app stops reading
them)** drops
`clients.client_partner`, `clients.niche`, `niches.legacy_value`, the `client_niche` enum, the
two sync triggers and their functions, and removes `niche` from `client_overview` (the view and
its dependents `am_operation_overview` and `portfolio_performance_month_to_date` are
recreated; every other column is unchanged, `client_overview.client_partner` stays). The
archived-entry rule moves to `trg_01_check_client_lookups`: an archived CP or niche stays on
the clients that have it but cannot be newly assigned (error `23514`). `import_clients` takes
ids only: a row with `client_partner` or `niche` text and no matching id is rejected (`22023`);
`client_partner` sent next to `client_partner_id` is a display name and is ignored. History
events written before `0010` may still carry `client_partner` / `niche` keys.

## 10. Funnel metrics, period comparison and history (migrations `0008`, `0009`)

**New report fields.** `performance_reports` and `performance_report_campaigns` gain
`page_views` (bigint), `sales` (integer) and `revenue` (numeric 14,2), all nullable and
`>= 0`, plus the generated `connect_rate`, `cost_per_sale` and `roas` (section 3). Bookings
are still `booked_calls`. Entry is manual for now (Meta import later).
`client_performance_month_to_date`, `client_overview` (`mtd_page_views`, `mtd_sales`,
`mtd_revenue`, `mtd_connect_rate`, `mtd_cost_per_sale`, `mtd_roas`) and
`portfolio_performance_month_to_date` append the same columns; nothing existing changed.

**Funnel step rates (`0009`).** `opt_in_rate`, `booking_rate` and `close_rate` (percent,
section 3) are generated columns on both report tables and are appended to
`private.performance_totals`, `performance_summary` and `performance_by_client` (plus
`compare_opt_in_rate`, `compare_booking_rate`, `compare_close_rate`), `performance_series`,
`client_performance_month_to_date` (plus `previous_*`), `client_overview` (`mtd_opt_in_rate`,
`mtd_booking_rate`, `mtd_close_rate`) and `portfolio_performance_month_to_date`. Changing the
output columns meant dropping and recreating `performance_totals`, the three RPCs and the
month-to-date / overview / AM / portfolio views in one transaction, with the same arguments,
grants, comments and existing columns.

**How a range is counted** (one rule for every view and RPC, `private.performance_totals`):

1. Each (client, day) in the range is owned by one report (section 3).
2. A report counts **by day**: each day it owns gets a per-day value. Without overlapping
   reports that is `total / its days`, so a Nov 1–30 report counts 23/30 in Nov 1–23 and
   7/30 in Nov 24–30; a report that only partly overlaps the range is never counted whole
   nor dropped. **Since `0015`** a report with more specific reports inside its span puts
   only its remainder on its own days, field by field (section 14.2).
3. Sums are `NULL` when no counted report filled that field (`NULL` = not reported, `0` =
   reported zero). Blended ratios come from the sums, never from averaging ratios.
4. Connect rate, cost per sale and ROAS only use reports that filled their own field: connect
   rate = page views / clicks **of the reports that have page views**; cost per sale and
   ROAS use the spend of the reports that have sales / revenue. A month where only half the
   reports have page views is not diluted. Since `0009` the same applies to opt-in rate
   (leads **of the reports that have page views** / page views) and close rate (sales /
   bookings **of the reports that have sales**), so partial reporting neither inflates nor
   dilutes them. CTR, CPC, CPL, cost per booking and booking rate (bookings / leads, both core
   fields) keep the plain rule (all counted reports).
5. Counts are rounded like month to date (spend and revenue 2 decimals, leads, bookings and
   sales 1 decimal, clicks, impressions and page views whole); ratios come from the unrounded
   sums. The portfolio view sums rounded per-client values, so its old columns can differ by
   a cent or 0.1 from `performance_summary` over the same clients.

**Daily series** (`performance_series`): each day gets the value from
`private.report_day_values` (section 14.2; `totals / its days` when nothing overlaps; all
values 2 decimals). Summing a series over a range gives
the range totals.

**RPCs** (`SECURITY INVOKER`: RLS decides the clients and reports; viewers and managers see
everything they can read, AMs only their own clients). Filters: `p_client_ids`,
`p_client_partner_ids`, `p_niche_ids` (NULL or empty = no filter, matched on the current CP
and niche of each client), `p_active_only` (default `false`: clients paused or churned
**today** are still counted, so past periods do not change when a client is paused). Ranges
need both ends, `to >= from`, at most 731 days (error `22023` otherwise).

- `performance_summary(p_from, p_to, p_compare_from, p_compare_to, filters, p_active_only)`
  returns one row: `period_from/to/days`, `compare_from/to/days`, `clients_in_scope`, then for
  the period `report_count`, `clients_with_data`, `covered_days` (distinct days with data),
  `covered_client_days`, `covered_from/to`, the 8 totals and 7 ratios (`ctr`, `cpc`,
  `connect_rate`, `cpl`, `cost_per_booking`, `cost_per_sale`, `roas`; `0009` appends
  `opt_in_rate`, `booking_rate`, `close_rate`), and the same with a
  `compare_` prefix (all `NULL` without a comparison).
- `performance_by_client(same args)`: one row per client in scope (clients without reports
  included), ordered by spend.
- `performance_series(p_from, p_to, filters, p_active_only, p_by_client)`: one row per day
  (per client and day when `p_by_client`), every day present.
- `pipeline_series(p_from, p_to, p_client_ids, p_client_partner_ids, p_niche_ids)`: one row
  per day with `has_data`, `clients`, `in_pipeline`, `building`, `onboarding`, `ads_live`,
  `paused`, `churned`, `vsl_recorded` (the Overview definitions: everything except `churned`
  counts clients in the pipeline) and `stage_counts` (jsonb, pipeline column to count).
  CP and niche filters use the values of that day.

**Partial data.** A period is partial when a client that reported has days without a report
(`covered_client_days < clients_with_data × days`) or a day has no report at all;
`periodCoverage` in `features/media-buying/performance-model.ts` exposes it as
`coverage.isPartial`. Clients that never reported (for example, still building) do not make a
period partial.

**Pipeline history: `client_daily_snapshots`.** One row per client per business day on which
its state changed: phase, status and behavior, CP, niche, the `client_overview` flags
(`in_pipeline`, `pipeline_column`, `is_paused`, `is_churned`, `ads_live`, `is_building`,
`vsl_recorded`) and `is_deleted`. A day without a row carries the latest earlier row forward.

- Written by statement triggers (`trg_95_snapshot_*`) after insert, update or delete on
  `clients`, update on `client_assets` (VSL) and update on `client_statuses` (behavior). They
  upsert the row of business today from `client_overview`, so the flags keep one definition
  and no cron is needed. A snapshot failure only raises a warning; it never blocks a save.
- No foreign key: a deleted client keeps its history and gets a final `is_deleted` row.
  Readable by `can_read_all()` users and by AMs for their current clients; nobody writes it
  through the API.
- Backfill (once, in `0008`): business days from 2026-11-20 (history is complete since `0003`,
  applied the evening of 11/20 New York time) to yesterday are rebuilt by undoing the first
  later `client.updated` / `asset.updated` change of each field; today comes from
  `client_overview`. Days before 2026-11-20 have `has_data = false`. The backfill mirrors the
  `client_overview` flag rules because past states are not in the view.
- Optional safety net: `public.capture_client_daily_snapshots()` (service role only)
  re-captures every client; it can be scheduled with pg_cron but is not required.

## 11. Own profile and client transfer (migration `0011`)

**Profile fields.** `profiles` gains `job_title`, `phone` and `avatar_url` (all nullable).
Every signed-in active user, viewers included, can update `full_name`, `job_title`, `phone`
and `avatar_url` on their own row and nothing else (column grant + policy
`profiles_update_own`, which does not use `can_write()`). `role`, `is_active` and the other
columns stay out of reach. `trg_05_normalize_profile_fields` trims the values (empty becomes
`NULL` for the three new fields; names and titles get single spaces) and rejects bad input
with a readable message (`23514`); CHECK constraints `profiles_*_format` keep the same rules:

| Column       | Rule                                                                         | Error message                                                                                   |
| ------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `full_name`  | 1 to 120 characters; once set it cannot become blank or `NULL`               | `Name cannot be blank.` / `Name must be 120 characters or fewer.`                               |
| `job_title`  | 1 to 80 characters                                                           | `Job title must be 80 characters or fewer.`                                                     |
| `phone`      | up to 32 characters; digits, spaces and `+ ( ) - .` only; at least one digit | `Phone must be 32 characters or fewer.` / `Phone can only contain digits, spaces and + ( ) - .` |
| `avatar_url` | up to 1024 characters, `https://` only                                       | `Picture URL must be 1024 characters or fewer.` / `Picture URL must start with https://.`       |

**Avatars bucket.** Storage bucket `avatars`: public (pictures are served by their public URL),
2 MB per file, `image/png`, `image/jpeg`, `image/webp`. Path convention:
`<auth.uid()>/<file name>` (for example `<uid>/avatar.webp`). Policies on `storage.objects`
(`avatars_*_own`) let an active user select, insert, update and delete only objects whose
first folder is their own id; nobody can list another person's folder through the API.
The app stores the public URL in `profiles.avatar_url`.

**Moving clients.** One rule set, `private.apply_client_assignments(assignments, required_owner)`
(not callable by API roles): `assignments` is a JSON array of
`{"client_id": uuid, "to_profile_id": uuid}`; every client must exist and appear once; every
new owner must be active and not `tech` or `viewer` (same rule as `import_clients`); rows whose
owner does not change are skipped; all or nothing. Each moved client is logged by the existing
assignment trigger (`client.reassigned` / `client.assigned`, which also notifies the new owner);
no other event is written for the move.

- `transfer_clients(assignments jsonb) RETURNS integer`: active admins and managers only
  (`42501`); at least one row (`22023`), at most 1000. Returns how many clients changed owner.
- `offboard_team_member(target_user_id, reassign_to_id DEFAULT NULL, client_assignments jsonb
DEFAULT NULL)` replaces the two-argument version. `client_assignments` splits the portfolio
  (every listed client must belong to the person leaving and go to someone else);
  `reassign_to_id` is the owner of every client not listed. Every client must get an owner and
  the person must own zero clients afterwards. Since `0011` a viewer can no longer receive a
  portfolio. Self, admin and last-admin rules, group membership removal and the
  `user.offboarded` event are unchanged; the event payload adds `assignments`:
  `[{to_profile_id, clients, client_ids}]` (client ids are dropped, counts kept, if the payload
  would exceed the event size limit).

Errors the app should expect (all `RAISE` messages, shown as-is):

| Code    | Message                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `42501` | `Only active administrators can transfer clients.` / `Only active administrators can offboard team members.` (admins only since `0021`)                                                                                                                                                                                                                                                                                                                                                                           |
| `22023` | `Choose at least one client to transfer.` / `Client assignments must be a JSON array.` / `Move at most 1000 clients at a time.` / `Assignment N must be an object with client_id and to_profile_id.` / `Assignment N: client_id is not a valid id.` / `Assignment N: to_profile_id is not a valid id.` / `Client "X" appears more than once.`                                                                                                                                                                     |
| `P0002` | `Assignment N: client not found.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `23514` | `Choose an active Media Buyer for client "X".` / `Only Media Buyers, managers and admins can run a client's ads (client "X").` (since `0021`)                                                                                                                                                                                                                                                                                                                                                                     |
| `23514` | offboarding only: `Client "X" is not in this person's portfolio.` / `Choose someone other than the person leaving for client "X".` / `Choose a new owner for every client of this person (N without one).` / `Choose an active Media Buyer to receive this portfolio.` / `Choose an active Media Buyer for the portfolio.` / `Only Media Buyers, managers and admins can receive a client portfolio.` (since `0021`) / `This person still owns clients. Choose a new owner for every client before deactivating.` |

## 12. Close model and CRM lists (migration `0012`)

**Canonical columns.** `clients.close_model_id` → `public.close_models` and `clients.crm_id` →
`public.crms` (both nullable, indexed, `ON DELETE RESTRICT`). Both tables have the same shape
and rules as `niches` (section 9): `name` (1 to 120 characters, unique case-insensitively among
non-archived rows, stored trimmed with single spaces), `sort_order`, `archived_at`,
`created_at`, `updated_at`. Every active user (viewers too) reads; only admins and managers
(`private.is_manager()`) insert, rename, reorder and archive. Nothing is deleted. Both tables are
in the `supabase_realtime` publication.

Seeds (sort order 10, 20, ...):

- `close_models`: Application, Webinar, VSL, Challenge, Workshop, DM / Chat
- `crms`: GoHighLevel, HubSpot, Salesforce, Close

Backfill: the one client with `crm = 'Hubspot'` got the HubSpot `crm_id` (no `last_update`
change, no history event). No client had a `close_model`.

**Archived entries.** `trg_01_check_client_lookups` now also fires on `close_model_id` and
`crm_id`: an archived entry stays on the clients that already have it but cannot be newly
assigned (`23514`, `Close model "X" is archived and cannot be newly assigned.` /
`CRM "X" is archived and cannot be newly assigned.`).

**History.** `client.updated` events record `close_model_id` / `crm_id` with `from` / `to`
(ids) and `from_label` / `to_label` (names), like `niche_id`.

**RPCs (managers only, `42501` otherwise; run as the caller):**

- `import_close_models(names text[])` / `import_crms(names text[])` → `TABLE (id uuid, name
text, outcome text)`. Upsert a pasted list by case-insensitive name; outcome `created`,
  `restored` (an archived match is un-archived) or `existing`. 1 to 500 names (`22023`); blank
  names ignored, repeats counted once; names over 120 characters rejected (`22001`).
- `reorder_close_models(ids uuid[])` / `reorder_crms(ids uuid[])` → `void`. Set `sort_order`
  10, 20, 30... in the given order; ids not listed keep their order.

**Reads.** `client_overview` appends `close_model_id` (uuid), `close_model_name` (text),
`crm_id` (uuid) and `crm_name` (text). Every existing column keeps its name, type and
position; `close_model` and `crm` still return the deprecated values. The view was replaced in
place (`CREATE OR REPLACE`), so `am_operation_overview`, `portfolio_performance_month_to_date`
and the grants did not change.

**Import.** `import_clients(jsonb)` accepts `close_model_id` and `crm_id` per row (uuid, must
exist and not be archived; otherwise `23503`, `Row N: close model is not in the list or is
archived.` / `Row N: CRM is not in the list or is archived.`). The legacy `close_model` (enum
label) and `crm` (text) keys are still accepted and written to the deprecated columns.

**Deprecated columns.** `clients.close_model` (enum `public.close_model`) and `clients.crm`
(text) stay untouched and are not synced with the ids. New code reads and writes only
`close_model_id` / `crm_id`. A later destructive migration drops them (and the enum), only with
Jesiel's OK.

## 13. Stage requirements and auto-advance (migration `0014`)

Decided 2026-11-30 (backlog C6, C16). Each of the 7 delivery stages has a list of requirements
managed in Settings; the 9 old assets became the first requirements.

**Catalog: `public.stage_requirements`.** `id`, `stage` (`client_phase`, never `Paused`),
`name` (1 to 120 characters, stored trimmed with single spaces, unique case-insensitively per
stage among non-archived rows), `sort_order`, `archived_at`, `legacy_asset` (`client_asset`,
unique, internal: maps the 9 seeded rows to the old enum; not writable through the API),
`created_at`, `updated_at`. Every active user reads; only admins and managers
(`private.is_manager()`) insert (`stage`, `name`, `sort_order`), rename, reorder and archive.
Nothing is deleted: delete = archive. The stage of a requirement cannot be changed.

Seeds (sort order 10, 20, ...):

| Stage                    | Requirements                                      |
| ------------------------ | ------------------------------------------------- |
| Onboarding               | Ad account, iClosed                               |
| Build                    | Intro deck, Landing + TY page, VSL script, Emails |
| Approval                 | (none)                                            |
| Editing                  | VSL recorded, TY video, Ad creatives              |
| Go live, Optimize, Scale | (none)                                            |

**Per client: `public.client_requirements`.** `id`, `client_id` (cascade on client delete),
`requirement_id` (restrict), `status` (`asset_status`: Not started, In progress, Sent, Approved,
Not approved), `link`, `notes`, `status_changed_at`, `created_at`, `updated_at`; unique
`(client_id, requirement_id)`. Read and write scope are the same as `client_assets`
(`accessible_client_ids()` / `writable_client_ids()`); the API can update only `status`, `link`
and `notes`. Rows are created by triggers only:

- a new client gets one row per active requirement (`trg_create_client_requirements`);
- a new requirement gets one row per client, `Not started`, including clients already past
  that stage; a restored requirement fills in clients created while it was archived
  (`trg_90_spread_stage_requirement`). Neither moves any client.

Archived requirements keep their client rows (history survives) but disappear from every count.
Since `0027` a requirement can also apply to some close models only; requirements that do not
apply to a client's close model keep their rows too and are left out of that client's counts and
auto-advance (section 19).

**Backfill.** Every `client_assets` row was copied (status, link, notes, `status_changed_at`,
timestamps) to the requirement with the same `legacy_asset`: 81 rows for 9 clients, checked
inside the migration. No history was written and `last_update` did not move.

**On every change** (status, link or notes): `status_changed_at` (status only), the client's
`last_update`, a `requirement.updated` event (section 4) and today's snapshot
(`trg_95_snapshot_requirements_update`).

**Auto-advance** (`trg_92_advance_client_stage`, statement-level). After an UPDATE that turns a
requirement `Approved`, the client moves to the next stage when:

1. the approved requirement is active, belongs to the client's current `phase` and (since
   `0027`) applies to the client's close model;
2. every active requirement of that phase that applies to the client is `Approved`;
3. the phase is not `Scale` or `Paused`.

One step per statement, even when the statement approves two stages at once. A stage with no
active requirements (since `0027`: no applicable requirements) never auto-advances; the client is
moved by hand, as before. Archiving, restoring or adding a requirement, changing its close models
or changing a client's close model never advances anyone retroactively: only status changes do.
The move is a plain `UPDATE clients SET phase`, so `last_update`, the `client.updated` event and
the daily snapshot are the same as for a manual move; the event adds `automatic: true` and
`trigger`. The actor is the user who approved the requirement. Manual phase changes are
unchanged.

**RPCs (managers only, `42501` otherwise; run as the caller):**

- `import_stage_requirements(stage client_phase, names text[])` → `TABLE (id uuid, name text,
outcome text)`. Upsert within the stage by case-insensitive name; outcome `created`,
  `restored` or `existing`. `Paused` or `NULL` stage → `22023`; 1 to 500 names (`22023`); names
  over 120 characters → `22001`.
- `reorder_stage_requirements(stage client_phase, ids uuid[])` → `void`. `sort_order` 10, 20,
  30... in the given order; ids of other stages are ignored.

**Reads.** `client_overview` computes the `assets_*` columns and `vsl_recorded` from
`client_requirements` (section 2) and appends `stage_requirements_total` and
`stage_requirements_done`. Since `0027` all of them count only the requirements that apply to
the client's close model (section 19). Every other column kept its name, type and position, so
`am_operation_overview` (including `assets_not_approved`), `portfolio_performance_month_to_date`,
`capture_client_snapshots` and `pipeline_series` follow without changes. Both tables are in the
`supabase_realtime` publication.

**Deprecated: `client_assets`.** No indicator reads it. Its triggers stay so the app published
before the new screens keeps working; meanwhile a change to a `client_assets` row is mirrored to
the matching requirement (`trg_93_mirror_asset_to_requirement`) without a second event or
`last_update` touch, and it can auto-advance the client. `client_assets`, the mirror, the
`client_asset` enum and `stage_requirements.legacy_asset` are dropped in the cleanup sprint (C10).

## 14. Management dashboard and overlapping reports (migration `0015`)

Decided 2026-12-01 (backlog C11, C15). The Overview becomes a management dashboard that shows
the same headline block as the top of Reports. Every indicator is defined once, in
`public.management_dashboard`; both screens render it.

### 14.1 `clients.onboarding_started_at`

`timestamptz`, nullable: when the client first entered the `Onboarding` stage. Written only by
`trg_02_onboarding_started_at` (`private.set_onboarding_started_at()`):

- insert with `phase = 'Onboarding'` → `now()`; insert in any other stage → `NULL`;
- update that moves `phase` to `Onboarding` while the column is `NULL` → `now()`;
- the first entry is kept: leaving and re-entering Onboarding does not overwrite it ("new"
  means new to the agency, not a restart of the process);
- API users (`authenticated`) cannot write it (their value is ignored); privileged roles
  (migrations, service role, SQL editor) can set or correct it.

It is a bookkeeping field (`private.client_bookkeeping_fields()`): it never moves
`last_update` or writes a history event on its own. `client_overview` appends it.

Backfill (in `0015`): the first logged move to Onboarding (`client.created` with phase
Onboarding, `client.updated` with `changes.phase.to = 'Onboarding'`); otherwise `created_at`
when the client started in Onboarding (its first daily snapshot, or its current phase when it
has none). Clients imported in a later stage stay `NULL` and never count as new. Result on
2026-12-01: 1 of the 9 clients (Nicole Zwally, `2026-11-21 00:44 UTC` = business day
2026-11-20); the other 8 were imported in Build or Paused on 2026-11-20 with no history, so
they are `NULL`. A correct date can be set by hand with a privileged SQL update.

### 14.2 Overlapping reports: the exact rule

Applied separately to each field (spend, impressions, clicks, page views, leads, bookings,
sales, revenue). A report takes part in a field only if it filled that field.

1. **Each (client, day, field) counts once.** It belongs to the most specific report that
   filled the field and covers the day: the shortest period; on a tie, the one with fewer days
   outside that day's calendar month; then the most recently saved (`updated_at`, `created_at`,
   `id`). Two reports with the same span cannot exist (unique `client_id, period, period_end`).
2. **A report puts its remainder on the days it owns.** Reports are valued from the shortest
   period up. For a report R and a field: `remainder = R.total − (sum of the values that
strictly shorter reports hold on the other days of R's span)`, never below 0, spread evenly
   over the days of R's span that no strictly shorter report holds. Same-length reports never
   reduce each other; they split the shared days by the tie-breaks.

Consequences:

| Case                 | Reports                                   | Result                                                                   |
| -------------------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| Week inside month    | Mar 1–31 $3,100; Mar 8–14 $1,400          | March $3,100; the week $1,400; Mar 1–7 $495.83 (1,700 / 24 × 7)          |
| Three levels         | + Mar 10 $500                             | March $3,100; the week $1,400; Mar 10 $500; Mar 11–14 $600               |
| Partial overlap      | Mar 1–15 $1,500; Mar 10–20 $2,200         | Mar 1–20 $2,500; Mar 1–15 $1,500                                         |
| Same length, shifted | Feb 26–Mar 4 $700; Mar 1–7 $1,400         | Feb $300; March $1,400                                                   |
| Gaps                 | Mar 1–5 $500; Mar 11–15 $1,000            | Mar 1–15 $1,500 over 10 covered days; Mar 6–10 no data                   |
| Week without revenue | Month revenue $31,000; week revenue empty | March revenue $31,000; ROAS uses the spend of the days that have revenue |
| No overlap           | any                                       | `total / its days` per day, as before `0015`                             |

A report fully covered by shorter ones adds nothing for that field. If shorter reports add up
to more than the longer one, the longer one adds 0 (the data is inconsistent; the totals are
then above the longer report).

Since `0031`, days Meta imported count as the most specific report: they are placed before any typed
report, and a longer typed report spreads only its remainder over the other days (section 20).

What was broken before `0015` (C15): a report always spread its whole total over its days, so
a month with a week inside counted the week twice (the example above summed to $3,800 instead
of $3,100; the partial overlap to $3,100 instead of $2,500), and ownership was per day for all
fields at once, so a weekly report without sales or revenue erased the month's sales and
revenue on its days.

`report_count`, `covered_days`, `covered_client_days` and `clients_with_data` still use the
whole-day owner (`private.report_day_owners`, any field). `private.report_day_values` feeds
`private.performance_totals` (month-to-date views, `performance_summary`,
`performance_by_client`, `management_dashboard`) and `performance_series`; their signatures
and columns did not change. The client report form preview (`reportCoverage` in
`report-form.ts`) still mirrors ownership only.

### 14.3 `public.management_dashboard`

`management_dashboard(p_from date, p_to date, p_compare_from date DEFAULT NULL,
p_compare_to date DEFAULT NULL, p_client_ids uuid[] DEFAULT NULL, p_client_partner_ids
uuid[] DEFAULT NULL, p_niche_ids uuid[] DEFAULT NULL, p_active_only boolean DEFAULT false)`,
`SECURITY INVOKER`, same arguments, scope and errors as `performance_summary` (section 10):
filters match the client's current CP and niche, NULL or empty = no filter; ranges need both
ends, `to >= from`, at most 731 days (`22023`). Returns one row:

| Column                                                                     | Definition                                                                    |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `period_from`, `period_to`, `period_days`                                  | The period                                                                    |
| `as_of`                                                                    | `least(p_to, business today)`: the day the client counts refer to             |
| `compare_from`, `compare_to`, `compare_days`, `compare_as_of`              | Same for the comparison (`NULL` without one)                                  |
| `clients_in_scope`                                                         | Clients matching the filters (RLS applies)                                    |
| `active_clients`                                                           | In scope and not paused or churned (`client_overview.is_inactive`) on `as_of` |
| `new_clients_30d`                                                          | Active and `onboarding_started_at` (business date) in `as_of − 29 .. as_of`   |
| `new_clients_120d`                                                         | Active and `onboarding_started_at` in `as_of − 119 .. as_of`                  |
| `report_count`, `clients_with_data`, `covered_days`, `covered_client_days` | Data coverage, as in `performance_summary`                                    |
| `spend`, `revenue`, `sales`, `leads`, `booked_calls`                       | Totals (section 14.2); `NULL` = not reported                                  |
| `roas`                                                                     | revenue / spend of the days with revenue                                      |
| `cost_per_sale`                                                            | spend of the days with sales / sales (CAC)                                    |
| `close_rate`                                                               | sales × 100 / bookings of the days with sales                                 |
| `booking_rate`                                                             | bookings × 100 / leads                                                        |
| `compare_*`                                                                | The same indicators for the comparison period (`NULL` without one)            |

Client counts for `as_of` on or after business today come from `client_overview`; for an
earlier day, from `client_daily_snapshots` (latest row on or before the day; deleted, paused
and churned clients are not active). Before the first snapshot (2026-11-20) they are `NULL`.
Results come from `private.performance_totals`, so they always equal `performance_summary`
for the same arguments. The sales funnel is `leads → booked_calls → sales` summed over every
client in scope.

## 15. Ad tests and runs (migration `0017`, backlog C17)

Decided 2026-12-01: a test is reusable; each execution (run) belongs to exactly one client;
a test has at most one open run; after a run finishes the test can start again for any client
(the same one included) and every run stays as history; a test can be created from a client's
profile.

**`public.ad_tests`** (the idea, a shared library): `id`, `angle` (required, not blank), `hook`,
`awareness_level`, `format`, `creative_link`, `notes`, `created_by` (always the caller, set by
trigger), `created_at`, `updated_at`, `archived_at`. Text is stored trimmed (blank becomes `NULL`).
Dropped in `0017` (the table had 0 rows): `client_id`, `status`, `campaign`, `ad_set`,
`start_date`, `end_date`, `spend`, `impressions`, `clicks`, `leads`, `booked_calls`, `ctr`, `cpc`,
`cpl`, `cost_per_booked_call`, the `ad_tests_date_order` check and the indexes on client and status.

**`public.ad_test_runs`** (one execution for one client): `id`, `test_id` → `ad_tests`,
`client_id` → `clients`, `status` (`ad_test_status` except `Idea`, default `Briefed`), `campaign`,
`ad_set`, `start_date`, `end_date`, `spend`, `impressions`, `clicks`, `leads`, `booked_calls`,
`sales`, `revenue`, generated `ctr`, `cpc`, `cpl`, `cost_per_booked_call`, `cost_per_sale`, `roas`
(section 3 formulas), `notes`, `finished_at`, `created_by`, `created_at`, `updated_at`.

| Rule                                   | Where                                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open run = status not `Winner`/`Loser` | everywhere                                                                                                                                                          |
| One open run per test                  | partial unique index `ad_test_runs_one_open_per_test`; trigger raises a readable `23505` first (names the client when the caller can see it, else "another client") |
| `finished_at`                          | trigger only: `now()` when the run becomes `Winner`/`Loser`, kept on `Winner` ↔ `Loser`, cleared on reopen. Check: finished ⇔ `finished_at` set                     |
| Reopen a finished run                  | allowed only while no other run of the test is open (`23505` otherwise)                                                                                             |
| `test_id`, `client_id`                 | fixed after insert (`23514`); start a new run instead                                                                                                               |
| Archived test                          | cannot start a run (`23514`); a test with an open run cannot be archived (`23514`)                                                                                  |
| Delete                                 | deleting a client deletes its runs; deleting a test that has runs fails (`23503`): archive it                                                                       |
| "Idea"                                 | not stored: a test with no open run (see `ad_test_overview.status`)                                                                                                 |

**Access.** `ad_tests`: every active user reads; writers (`can_write()`) insert and update;
delete by a manager or the creator. `ad_test_runs`: read `accessible_client_ids()`, write
`writable_client_ids()` (the old `ad_tests` scope). Viewers read everything and write nothing.

**RPCs** (both `SECURITY INVOKER`, RLS applies):

- `start_ad_test_run(test_id uuid, client_id uuid) returns ad_test_runs`: new `Briefed` run.
  Errors: `42501` viewer or no write access to the client, `P0002` test or client not found
  (a client outside the caller's scope reads as not found), `23514` archived test, `23505` the
  test has an open run.
- `create_ad_test_for_client(client_id, angle, hook, awareness_level, format, creative_link,
notes) returns table (test_id, run_id)`: client-profile flow, test and first run in one
  transaction. Same errors, plus `23514` for a blank angle.

**`public.ad_test_overview`** (`security_invoker`): one row per test (archived included,
`is_archived`). `is_running` is true when any open run exists, even on a client the caller
cannot see (`private.ad_test_open_run_test_ids()`). `status` = the open run's status, `Idea`
when nothing is open, `NULL` when the open run is on a client the caller cannot see.
`open_run_*` = the open run (client name, status, dates, totals, ratios). `run_count`,
`finished_run_count`, `winner_count`, `loser_count`, `client_count` count the runs the caller
can see. `last_*` = the latest finished run (`last_result` is `Winner`/`Loser`, client, totals,
CPL, cost per booked call, cost per sale, ROAS). A client's runs are `ad_test_runs` filtered by
`client_id` (embed `ad_tests` through `test_id`).

**`client_overview`**: `ad_tests_total`, `ad_tests_live`, `ad_tests_winners` now count the
client's runs (any, `Live`, `Winner`). Names and types unchanged, so `am_operation_overview`
is unchanged.

**History** (`activity_events`, `subject_type = 'ad_test_run'`, `client_id` = the run's client,
`recipient_id` = its owner): `ad_test_run.started` (`status`), `ad_test_run.updated`
(`changes.status.from/to`, status changes only) and `ad_test_run.deleted` (not logged when the
client itself is deleted). Every payload carries `test_id`, `angle` and `client_name` as labels.
**Client `last_update`** (migrations `0018`, `0019`): `trg_90_touch_client_from_ad_test_run`
moves `clients.last_update` to `now()` when a run is inserted (started), when its `status`
changes (`0018`) and when any result changes: `spend`, `impressions`, `clicks`, `leads`,
`booked_calls`, `sales`, `revenue` (`0019`), like requirement changes do. Editing only campaign,
ad set, dates or notes, saving the same values again and deleting a run do not touch the
client. The touch writes only the bookkeeping field `last_update`, so no `client.updated` event
is logged. The run's own history events still log status changes only.

**Realtime**: `ad_tests` and `ad_test_runs` are in `supabase_realtime`.

## 16. Roles and access (migrations `0020`, `0021`, `0022`, `0023`)

**Roles**, highest first; each role can do everything the roles below it can, except that
`viewer` is read-only:

| Role             | Reads                                         | Writes                                                                                                                                 |
| ---------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `admin`          | every client                                  | everything. Only role for Team & access and Settings                                                                                   |
| `manager`        | every client                                  | every client-data write on every client (clients, requirements, assets, reports, ad tests and runs, delete client, change Media Buyer) |
| `media_buyer`    | clients where `assigned_am_id` = self         | the same writes on their own clients; creates ad tests; cannot change a client's Media Buyer                                           |
| `client_partner` | clients where `client_partner_user_id` = self | creates clients (rules below); updates detail fields and status of their own clients                                                   |
| `viewer`         | every client                                  | nothing (own profile fields and own notifications' `read_at`, section 11)                                                              |

New sign-ins are still `viewer`. Lookup lists (statuses, niches, close models, CRMs, stage
requirements, Client Partner list) and `ad_tests` (shared library) stay readable by every
active user. `profiles.is_manager` (generated) is unchanged: admin or manager.

**Legacy values.** `account_manager` and `tech` stay in the enum only so the app deployed before
`0021` keeps working. `trg_04_map_legacy_role` turns either into `media_buyer` on every write
and CHECK `profiles_role_current` forbids them. `set_user_role` maps them the same way. They are
dropped in the Database cleanup release. New code must never send them.

**Helpers** (`private`, `SECURITY DEFINER`): `current_user_role()` (role of the active signed-in
user, else `NULL`), `is_admin()`, `is_manager()` (admin or manager), `can_read_all()` (admin,
manager, viewer), `can_write()` (admin, manager, media_buyer), `accessible_client_ids()` (read
scope above), `writable_client_ids()` (admin and manager: every client; media buyer: own).
Every client-scoped policy (`client_assets`, `client_requirements`, `performance_reports`,
`performance_report_campaigns`, `ad_test_runs`, `activity_events`, `client_daily_snapshots`) uses
them. The views are `security_invoker` and the report RPCs (`performance_summary`,
`performance_by_client`, `performance_series`, `pipeline_series`, `management_dashboard`) are
`SECURITY INVOKER`, so aggregates count only the caller's visible clients.
`am_operation_overview` no longer requires `can_read_all()`: a media buyer or Client Partner gets
rows for their own clients only.

**Admin only** (was admin or manager): `transfer_clients`, `offboard_team_member`,
`reactivate_team_member`, `link_client_partner`, `set_user_role` (already admin only), insert
and update on `stage_requirements`, `client_statuses`, `client_partners`, `niches`,
`close_models`, `crms`, `operational_groups` and memberships, and the `import_*` / `reorder_*`
RPCs of those lists (`42501` `Only admins can manage ...`). `offboard_team_member` now leaves the
person as `viewer` (was `account_manager`).

**Media Buyer** (`clients.assigned_am_id`, the person who runs the ads) must be an active
`admin`, `manager` or `media_buyer` (`transfer_clients`, offboarding, `import_clients`).
`set_user_role` refuses `client_partner` or `viewer` for someone who is still the Media Buyer of
a client (`23514`). `import_clients` is for admins, managers and media buyers.

**Client Partner users.** `client_partners.profile_id` (unique, set only by the RPC below) links a
list entry to a Hub user; `clients.client_partner_user_id` is the client's Client Partner user.
`trg_06_sync_client_partner_user` keeps them consistent:

- writing `client_partner_id` sets `client_partner_user_id` to the entry's linked user (`NULL`
  while the entry is not linked); clearing it clears the user;
- writing only `client_partner_user_id` (must be an active `client_partner` user, else `23514`
  `Choose an active user with the Client Partner role.`) sets `client_partner_id` to the entry
  linked to that user (`NULL` when none).

`client_partner_user_id` is a bookkeeping field: it never moves `last_update` and is not
logged. `client_overview.client_partner` is the linked user's `full_name` when there is one,
else the list name; `client_overview` appends `client_partner_user_id` as its last column.

`public.link_client_partner(p_client_partner_id uuid, p_profile_id uuid) RETURNS integer`
(admins only, idempotent): sets the user's role to `client_partner`, sets
`client_partners.profile_id` and `client_partner_user_id` on every client of that entry, and
returns how many clients the entry has. Errors: `42501` `Only active administrators can link
Client Partners.`; `22004` `Choose a Client Partner and a user.`; `P0002` `Client Partner not
found.` / `User not found.`; `23514` `This user is deactivated. Restore the account first.` /
`Only a Viewer or a Client Partner user can be linked to a Client Partner (this user is ...).` /
`Client Partner "X" is archived. Restore it first.`; `23505` `Client Partner "X" is already
linked to Y.` / `Y is already linked to Client Partner "X".`

**Unlink on role change** (migration `0022`). When a profile's role changes away from
`client_partner` by any path (`set_user_role`, `offboard_team_member`, a direct update),
`trg_30_unlink_client_partner_on_role_change` (AFTER UPDATE OF role on `profiles`) clears
`client_partners.profile_id` for their entry and `clients.client_partner_user_id` on their
clients. `clients.client_partner_id` stays, so those clients keep the list name, and the entry
can be linked to another user. No `last_update` move, no activity event.

**Client Partner writes** (`trg_05_protect_managed_client_fields`, API users only):

- Insert: `client_partner_user_id` defaults to self (another value: `42501`);
  `client_partner_id` becomes their linked entry, or `NULL` when not linked (another entry:
  `42501`); `assigned_am_id` must be empty; `phase` must be `Onboarding` and `status_id` empty or
  the default Onboarding status. Errors (`42501`): `You can only create clients with yourself as
the Client Partner.`, `Client Partners cannot choose a client's Media Buyer.`, `A new client
starts in Onboarding.`, `A new client starts with the default Onboarding status.`
- Update of their own clients: any field except stage, Media Buyer and Client Partner
  (`42501` `Client Partners cannot change a client's stage.` / `Media Buyer.` /
  `Client Partner.`). Since `0023` they may change the Status (`status_id`) of their own
  clients; `trg_00_sync_client_status_catalog` still refuses an unknown or archived status, and
  a status change never moves the stage.
- No requirements, assets, reports, ad tests or runs (RLS), no delete.

For everyone else the old rule stays: only admins and managers change `assigned_am_id`
(`42501` `Only managers can reassign a client.`).

**Data in `0021`.** No profile held `account_manager` or `tech`. Every client's Media Buyer is
Jesiel (`jesiel@mediascaling.com`); all 9 clients already had him, so no row changed.

## 17. Claude connector (migration `0023`, release "Claude connector for CPs")

The Claude connector is a remote MCP server, Supabase Edge Function `mcp`
(`supabase/functions/mcp/`). Setup, tools and troubleshooting: `docs/CLAUDE_CONNECTOR.md`.

- **Identity.** Supabase Auth is the OAuth 2.1 server. Each person connects with their own Hub
  user; Claude then calls the function with that user's access token. The function verifies it
  (`withSupabase({ auth: 'user' })`, project JWKS) and runs every query with a client scoped to
  that token. No secret key is used, so RLS (section 16) and the clients triggers decide what each
  role may read and write, exactly as in the web app.
- **What it writes.** Only `public.clients`: insert (same rules as the New client form) and
  updates of the Details fields Name, Company, Offer, Niche, Ticket, Close model, CRM, Monthly ad
  budget, Ad account ID, Onboarding form, Status and Links. Never Stage, Media Buyer or Client
  Partner (refused by the function, and for Client Partners also by
  `trg_05_protect_managed_client_fields`).
- **What it reads for results** (`get_client_results`, release "Client results via Claude", no
  migration). `public.performance_by_client(p_from, p_to, p_compare_from, p_compare_to,
p_client_ids => [client])` called as the caller (SECURITY INVOKER, section 10), with the
  comparison set to the Reports "Previous period" (full month vs the month before, month-to-date
  shape vs the same days of the previous month, otherwise the same number of days right before;
  `previousPeriod` in `supabase/functions/mcp/tools.ts` mirrors `comparisonRange` in
  `src/lib/compare-periods.ts`). Totals, rates and the
  overlap rule (section 14.2) come from the database, so the numbers match the Reports screen for
  the same dates. `report_count = 0` in a period means no reports logged: the tool returns null
  metrics and says so, never zeros; `covered_days < period_days` is reported as partial.
- **Source tagging** (`trg_00_tag_activity_event_source`, BEFORE INSERT on `activity_events`,
  function `private.tag_activity_event_source()`). When the request's JWT claims
  (`request.jwt.claims`) carry a `client_id` (only OAuth access tokens do), the event payload gets
  `source = 'claude_connector'` and `oauth_client_id = <client_id>`. A payload that already has a
  `source` key is left as is. No new column. To list connector changes:
  `SELECT * FROM activity_events WHERE payload->>'source' = 'claude_connector'`.
- **Tests.** `supabase/tests/claude_connector.sql` (database rules with connector claims) and
  `supabase/functions/mcp/tools.test.ts` (the tool handlers against the real database as
  throwaway users, rolled back): `node --experimental-strip-types supabase/functions/mcp/tools.test.ts`.

## 18. Client launch date (migrations `0024`, `0025`, release "Client launch date")

Decided 2026-12-02 and 2026-12-07 (plan: `docs/PLAN_LAUNCH_DATE_AND_CLAUDE_CONNECTOR.md`, F13).

**Columns** (`public.clients`, both `date`, nullable, no backfill):

- `expected_launch_date`: the day the ads are expected to go live.
- `launched_on`: the day the client launched, or (since `0025`) the later day its ads are
  scheduled to start: a future date is allowed. "Launched" = the client leaves Go live for a later
  delivery stage (Optimize or Scale). Trigger `trg_07_client_launch_dates`
  (`private.set_client_launch_dates()`, BEFORE INSERT OR UPDATE) sets it to
  `private.business_today()` the first time that happens, whether the move is manual or the
  auto-advance of section 13. It is never cleared by a later demotion, and a value written by
  hand in the same statement wins. Go live to Paused does not launch.

**Write rules** (API users; RLS still decides which clients each role writes, section 16):

| Who                               | `expected_launch_date`                    | `launched_on`      |
| --------------------------------- | ----------------------------------------- | ------------------ |
| `admin`, `manager`, `media_buyer` | set on create, change, clear              | set, change, clear |
| `client_partner`                  | set only on create (their own new client) | never              |
| `viewer`                          | no writes                                 | no writes          |

Errors (wording since `0026`, "Ads launch wording"): `42501` `Only Media Buyers and above can
change the expected ads launch.` / `Only Media Buyers and above can set the ads live date.`;
`23514` `The expected ads launch must be between 2020-01-01 and 2099-12-31.` / `The ads live date
must be between 2020-01-01 and 2099-12-31.` (range since `0025`; `0024` refused a future launch
date). The UI labels are "Expected ads launch" and "Ads live since". Both date changes are logged as
`client.updated` changes with US labels (section 4), and connector requests keep their
`source: 'claude_connector'` tag (section 17).

**Status** (`client_overview`, appended at the end, computed on read, no scheduler):

| `launch_status` | Rule                                                               |
| --------------- | ------------------------------------------------------------------ |
| `launched`      | `launched_on` is set, past or future (never overdue)               |
| `overdue`       | not launched and `private.business_today() > expected_launch_date` |
| `on_track`      | not launched and `expected_launch_date` is today or later          |
| `no_date`       | not launched and no `expected_launch_date`                         |

`days_overdue` = `business_today - expected_launch_date` when `overdue`, else `0`. Paused and
churned clients keep their status; only the bell leaves them out.

**Overdue bell** (`public.my_overdue_launches`, `security_invoker`): one row per client with
`launch_status = 'overdue'`, not inactive (`is_inactive` false), whose Media Buyer
(`assigned_am_id`) is the signed-in user. Columns: `client_id`, `name`, `business`, `phase`,
`expected_launch_date`, `days_overdue`. Nobody else gets the item, whatever their role. The rows are
computed on read, so they are not stored in `notifications` and have no read state: an item goes
away when the client launches, the date moves or the client is paused or churned.

## 19. Requirements by close model (migration `0027`, release v1.5.0)

Decided by Jesiel 2026-12-28. E-commerce and lead generation clients need different checklists,
so each stage requirement applies to every close model (the default) or only to the close models
tagged on it.

**Tags: `public.stage_requirement_close_models`.** `requirement_id` (cascade on requirement
delete), `close_model_id` (restrict), `created_at`; primary key `(requirement_id,
close_model_id)`. No rows for a requirement = it applies to every close model. Every active user
reads; nobody writes through the API (no insert, update or delete grants): only the two RPCs
below. In the `supabase_realtime` publication. Archiving a close model keeps its tags.

**Rule: `private.requirement_applies(requirement_id, close_model_id)`** (stable). True when the
requirement has no tags, else true only when the close model is one of its tags. A client with
no close model (legacy clients) sees only untagged requirements.

**No row churn.** `client_requirements` rows are still created for every requirement x client
(section 13). Applicability is computed on read, so changing a client's close model or a
requirement's tags only hides or shows rows; their statuses stay in history and come back when
the requirement applies again. Neither change moves a client: only a status change can
auto-advance (section 13, conditions 1 and 2 count only applicable requirements; a phase with
no applicable requirements never auto-advances).

**Reads.**

Since `0028` these views read the tags once and join them, instead of calling
`private.requirement_applies()` per row (85 ms down to 2 ms on the grid). Same rule: change both
together. The auto-advance trigger still uses the function.

- `public.client_requirements_scoped` (`security_invoker`, so the `client_requirements` RLS
  applies): every column of `client_requirements` plus `applies boolean`. Read only; writes go
  to `client_requirements`.
- `public.close_model_checklists` (`security_invoker`): one row per non-archived close model with
  `close_model_id`, `requirement_count` (active requirements that apply to it, tagged or
  untagged) and `client_count` (clients the caller can see with that close model, any status).
- `client_overview`: `stage_requirements_total/done`, every `assets_*` column, `assets_pct`,
  `vsl_recorded` and `last_asset_update` count only applicable requirements. Same columns, types
  and order, so `am_operation_overview`, `portfolio_performance_month_to_date`,
  `my_overdue_launches`, `capture_client_snapshots` and `pipeline_series` follow.

**RPCs** (admins only, like every Settings list since `0021`: `42501` `Only admins can manage
stage requirements.`; `SECURITY DEFINER` because the tag table has no API write grants, with the
caller's role checked first):

- `set_requirement_close_models(p_requirement_id uuid, p_close_model_ids uuid[])` → `void`.
  Replaces the tags of one active requirement atomically. Empty array or `NULL` = applies to
  every close model (every tag removed). Repeated ids count once. Errors (`22023`): `Requirement
not found.`; `This requirement is archived. Restore it before choosing close models.`; `Close
model is not in the list or is archived.` (unknown, archived or `NULL` id). Tags of close models
  archived after they were set are kept when a non-empty list is saved (the Settings screen lists
  only non-archived close models), so clients that still have an archived close model keep their
  checklist; an empty list removes them too.
- `copy_close_model_requirements(p_target uuid, p_source uuid)` → `integer`. Tags `p_target` on
  every active requirement tagged with `p_source` (untagged requirements already apply to it).
  Idempotent; returns how many requirements got the tag. Both ids must exist and not be archived
  (`22023` `Close model is not in the list or is archived.`).

**Close model required** (trigger `trg_01_require_close_model`,
`private.require_client_close_model()`, BEFORE INSERT OR UPDATE OF `close_model_id`; both errors
`23502`):

- INSERT without `close_model_id` by a signed-in caller (`auth.uid()` set: web app, Claude
  connector, `import_clients`): `Choose a close model. It decides the client's checklist.`.
  Writes without a signed-in user (migrations, maintenance, DB test fixtures) are exempt.
- UPDATE from a close model to `NULL`, by anyone: `The close model can't be cleared.`. Legacy
  clients with no close model keep working (other fields save) until one is set.
- `import_clients`: a row without `close_model_id` fails with `Row N: choose a close model. It
decides the client's checklist.` (`23502`), checked with the other row fields before any row
  is inserted, so the whole import is refused.

**Connector.** `create_client` requires `close_model` for every role (section 17); `update_client`
refuses `close_model: null`.

## 20. Meta campaign numbers (migrations `0029` to `0032`)

Step 1 of `docs/PLAN_META_INTEGRATION.md`: Meta's daily campaign numbers are stored apart from the
manual reports. Since `0031` they feed the results (rule below).

**Tables.** Read access is the same as `performance_reports` (`private.accessible_client_ids()`);
nobody writes through the API. A number Meta did not send is `NULL`, never 0.

- `public.meta_connections`: one row per client. `ad_account_id` (as `act_123`), `account_name`,
  `currency`, `timezone_name`, `status` (`connected` or `error`), `last_error`, `last_attempt_at`,
  `last_success_at`, and `lead_action_type` / `purchase_action_type`, the Meta events that count for
  this client (`NULL` until chosen). Compare `ad_account_id` with `clients.ad_account_id`: a client
  whose ID was removed or changed keeps the old row until the next sync of a new ID.
- `public.meta_daily_insights`: one row per client, ad account, campaign and day. `spend`,
  `impressions`, `clicks` (all clicks), `link_clicks`, `landing_page_views`, `actions` (counts by
  Meta action type, `{"lead": 3}`), `action_values` (money by action type), `synced_at`. Money is in
  the account's currency. `day` is the day in the ad account's time zone, not the Hub's business day.
- `public.meta_imported_days`: one row per client, ad account and day read completely from Meta, with
  or without ads. `day_closed` is `false` when the day was not over in the account's time zone at the
  time of the read. Since `0031` it also has the day's totals over the campaigns (`spend`,
  `impressions`, `link_clicks`, `landing_page_views`, `actions`, `action_values`; `NULL` when Meta
  sent none), written in the same transaction as the rows, so the results never read the campaign
  rows. **To know whether Meta imported a day, read this table, never the presence of
  rows in `meta_daily_insights`.** Meta can still adjust a closed day for 28 days.

- `public.meta_account_events` (`0031`): the action types each client and ad account ever sent. Written
  by `replace_meta_insights`, only added to. An event that is not there is "no data", never 0.
  `has_value`: the account sent it with a money value at least once.

**RPC `replace_meta_insights(p_client_id uuid, p_ad_account_id text, p_since date, p_until date,
p_closed_through date, p_rows jsonb)`** → `integer` (rows stored). `service_role` only. In one
transaction it replaces the rows of that client and account in the period (campaigns gone from Meta
disappear) and records every day of the period as imported, so call it only with a complete read.
`p_closed_through` is the last day already over in the account's time zone. Errors (`22023`): account
not like `act_123`, period backwards, over 400 days or in the future, last closed day missing or not
in the past, rows not an array, a row without campaign or day, a row outside the period. A repeated
campaign and day fails with `23505`. A refused call changes nothing.

**Edge Function `meta-sync`.** `POST /functions/v1/meta-sync`, optional JSON body:

- no body or `{}`: syncs every client that is not churned and has an Ad account ID, up to 4 accounts
  at a time. The Ad account ID on the client's profile is the only link between a client and an
  account; names are never compared. A client enters the next sync as soon as it has the ID and
  its account is shared with the Business Manager;
- `{ "client_id": "<uuid>" }`: syncs only that client;
- `{ "action": "accounts" }`: stores nothing and returns every ad account clients shared with the
  Business Manager (`<META_BUSINESS_ID>/client_ad_accounts`, all pages) as an array of `{ ad_account_id, name, currency, timezone_name,
client_id }`. `client_id` is the Hub client already using the account (churned ones included), or
  `null`.

Rules and answers:

- Caller: an active admin or manager (`Authorization: Bearer <user token>`), or the header
  `x-meta-sync-secret` with the value of `META_SYNC_SECRET`. The secrets and
  `META_BUSINESS_ID` live in Supabase Vault and are read through `meta_sync_config()` (`0030`,
  `0032`, `service_role` only); `npm run meta:store-token` writes them.
- Schedule (`0032`): the pg_cron job `meta-sync-hourly` calls it at minute 7 of every hour through
  pg_net, with the secret read from Vault at run time. Stop it with
  `SELECT cron.unschedule('meta-sync-hourly');`. Runs: `cron.job_run_details`; answers (kept a few
  hours): `net._http_response`.
- `200` of a sync: `{ synced, failed, clients: [{ client_id, ad_account_id, ok: true, since, until,
rows } | { client_id, ad_account_id, ok: false, error }] }`, in the order of the clients. A client
  that fails does not stop the others.
- `400` body that is not a JSON object, a bad `client_id` or an unknown `action`; `401` no valid
  sign-in or wrong secret; `403` other roles and deactivated users; `404` the requested client does
  not exist, is churned or has no Ad account ID; `405` not `POST`; `502` Meta refused the account
  list; `503` Meta token not stored; `500` the sync could not start. All are `{ error }`.
- When the token is invalid or a limit shared by all accounts is reached, it starts no new call to
  Meta and records the same error on the remaining clients.
- When a client's ad account changes, its chosen events go back to the defaults: they may not exist in
  the new account.
- CORS: only the Hub's origin (`HUB_APP_URL`, default the production URL) and `http://localhost:8080`.

**Meta and typed reports (decided 2026-12-29, migration `0031`).** The rule is per client and day, in
`private.report_day_values`, so `performance_summary`, `performance_by_client`, `performance_series`,
`management_dashboard`, the month-to-date views, `client_overview` and the Claude connector follow it.

- Meta's days count only for the client's **current** Ad account ID and only when the account is in USD
  (`private.meta_accounts`). Another currency is never converted.
- A day Meta imported, today included, uses Meta for spend, impressions, clicks (`link_clicks`), page
  views (`landing_page_views`) and leads (`lead_action_type`, default `lead`). Sales and revenue come
  from Meta only when `purchase_action_type` is set. Booked calls are always typed.
- Any other day uses the typed report. The two are never summed, and the typed row is kept.
- An imported day without ads is 0 for spend, impressions and clicks. Page views, leads, sales and
  revenue are 0 only when the account sent that event before (for revenue, with a value).
- A field Meta has no number for on an imported day uses the typed report, `NULL` when nothing was
  typed: page views and leads the account never sent, sales and revenue without a purchase event, and
  revenue of purchases sent without a value.
- A longer typed report keeps its remainder rule (section 14.2), field by field.
- `covered_days`, `covered_client_days` and `clients_with_data` count Meta's days. `report_count` still
  counts typed reports only, so it is 0 for a client with only Meta data: use the covered days to know
  whether there is data.
- CPL, CTR, CPC, cost per booking and booking rate keep the plain rule of section 10: a period that
  mixes days with and without lead data divides the whole spend by the known leads.

**`performance_day_sources(p_client_id uuid, p_from date, p_to date)`** (RLS of the caller) returns one
row per day: `day`, `source` (`meta`, `manual` or `none`) and `day_closed` (`NULL` unless `meta`).
Errors: `22023` as the other period RPCs. A client the caller cannot read gives `none`.

**View `client_meta_status`** (RLS of the caller), one row per client: `client_id`, `ad_account_id` (as
`act_123`), `state`, `last_error`, `last_success_at`, `account_name`, `timezone_name`, `currency`,
`lead_action_type`, `purchase_action_type`, `available_action_types`, `meta_fields`. `state`: `not_connected` (no ID),
`never_synced`, `connected`, `error` (last sync failed; days imported before still count) or
`wrong_currency` (not USD, not used). `meta_fields`: the fields Meta gives on imported days (`spend`,
`impressions`, `clicks`, and `page_views`, `leads`, `sales`, `revenue` once the account sent them); every
other field stays typed, so the form locks only these. Empty when the account is not used.

**`set_meta_events(p_client_id uuid, p_lead_action_type text, p_purchase_action_type text)`** saves both
events; `NULL` or blank is the default (`lead`; sales and revenue typed). Admins, managers and the
client's Media Buyer; others get `42501`. `22023` when the current account was never synced or never
sent the event.
