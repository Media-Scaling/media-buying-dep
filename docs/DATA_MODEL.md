# Data model: one source of truth

Every piece of client data lives in exactly one column, and every indicator is computed
in exactly one place, the database. Screens and reports only render those values.
The audit that led here is in [DATA_AUDIT.md](DATA_AUDIT.md).

## 1. Where each piece of data lives

| Data                                         | Single home                                                       | Notes                                                                                                     |
| -------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Stage / phase                                | `clients.phase`                                                   | 7 delivery stages + `Paused`                                                                              |
| Status                                       | `clients.status_id` → `client_statuses`                           | Name, color and behavior come from the catalog. The legacy `clients.status` mirror was dropped in `0004`. |
| Client Partner                               | `clients.client_partner_id` → `client_partners`                   | Admin-managed list (section 9). `assigned_am_id` is the internal owner for access control, never shown as CP |
| Niche                                        | `clients.niche_id` → `niches`                                     | Admin-managed list (section 9)                                                                            |
| Next step, missing from client, links, notes | `clients.*`                                                       |                                                                                                           |
| Asset statuses and links                     | `client_assets` (9 rows per client)                               | `status`, `link`, `notes`                                                                                 |
| Last update                                  | `clients.last_update`                                             | Written only by triggers (section 4)                                                                      |
| Performance                                  | `performance_reports`, `performance_report_campaigns`, `ad_tests` | Ratios are generated columns                                                                              |
| History                                      | `activity_events`                                                 | Immutable, written only by triggers/RPCs                                                                  |

## 2. Canonical rules (all in `public.client_overview`)

`client_overview` (migration `0002`, `security_invoker`, so RLS applies) has one row per
client with the client's own columns plus every derived indicator. All screens read it:
Overview, Pipeline, Clients list, client page, Assets grid counts, Reports rows, the
action queue and `am_operation_overview`.

| Rule                 | Column(s)                                   | Definition                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage n/7            | `stage_number`, `stage_total`, `stage_pct`  | Position of `phase` in the 7 stages; `NULL` when phase is `Paused`. `stage_pct = round(n × 100 / 7)`                                                                                                                                                                                                                                                                                         |
| Assets approved of 9 | `assets_done`, `assets_total`, `assets_pct` | Count of assets with status `Approved` / count of asset rows (9); `assets_pct = round(done × 100 / total)`. Also `assets_sent`, `assets_not_approved`, `assets_in_progress`, `assets_not_started`                                                                                                                                                                                            |
| VSL recorded         | `vsl_recorded`                              | The `vsl_recorded` asset is `Approved`                                                                                                                                                                                                                                                                                                                                                       |
| Paused               | `is_paused`                                 | `phase = 'Paused'` **or** status behavior `Paused`                                                                                                                                                                                                                                                                                                                                           |
| Churned              | `is_churned`                                | Status behavior `Churn`                                                                                                                                                                                                                                                                                                                                                                      |
| Inactive             | `is_inactive`                               | `is_paused OR is_churned`. Inactive clients are excluded from every indicator, attention list and total                                                                                                                                                                                                                                                                                      |
| In pipeline          | `in_pipeline`, `pipeline_column`            | Not churned. Column = `Paused` when paused, otherwise the phase; `NULL` when churned                                                                                                                                                                                                                                                                                                         |
| Ads live             | `ads_live`                                  | `stage_number ≥ 5` (Go live, Optimize, Scale) and not inactive                                                                                                                                                                                                                                                                                                                               |
| Building             | `is_building`                               | In pipeline, not paused, not ads live (stages 1–4)                                                                                                                                                                                                                                                                                                                                           |
| Days since update    | `days_since_update`                         | Business-calendar days between today and `last_update` (section 3)                                                                                                                                                                                                                                                                                                                           |
| Stalled              | `is_stalled`                                | Not inactive and `days_since_update ≥ 7` (`private.stall_days()`)                                                                                                                                                                                                                                                                                                                            |
| Needs attention      | `attention_reasons`, `needs_attention`      | Ordered reason keys, empty for inactive clients: `not_approved` (an asset is Not approved), `waiting_on_client` (missing from client is filled), `onboarding_incomplete` (form = Missing Info), `no_report` (ads live and no report this month), `no_next_step` (next step empty), `next_step_waiting` (next step mentions wait/waiting/awaiting/pending/blocked/chase/follow up), `stalled` |
| Risk score           | `risk_score`                                | Weights of the same reasons: 2 per not-approved asset, waiting on client 2, onboarding 1, no report 2, no next step 1, next step waiting 1, stalled 2. Used only to sort the action queue                                                                                                                                                                                                    |
| Month to date        | `mtd_*`                                     | From `client_performance_month_to_date` (section 3)                                                                                                                                                                                                                                                                                                                                          |

Portfolio totals: `public.portfolio_performance_month_to_date` sums `client_overview.mtd_*`
over active clients (`NOT is_inactive`) and computes blended CTR, CPC, CPL and cost per
booked call from the sums.

The app maps reason keys to labels in `src/features/portfolio/client-overview.ts`
(`attentionReasonLabel`); it never decides whether a reason applies.

## 3. Metrics, periods, dates

- **CTR** = clicks × 100 / impressions; **CPC** = spend / clicks; **CPL** = spend / leads;
  **cost per booked call** = spend / booked calls. Rounded to 2 decimals, `NULL` when the
  denominator is 0. Stored as generated columns on `performance_reports`,
  `performance_report_campaigns` and `ad_tests`; recomputed from summed totals in the
  month-to-date views. `calculateReportMetrics` in `report-form.ts` mirrors the formula only
  to preview an unsaved form (pinned by `test:business-calendar`).
- **Report period**: a report covers `period`..`period_end` (calendar dates, inclusive).
  **Month to date** = first day of the business month through business today. Each day
  counts once: on overlapping days the shortest report wins, then the one with fewer days
  outside the month, then the most recently saved; a report contributes the share of its
  totals for the days it owns. **Previous window** = the same number of days at the start
  of the previous month.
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
  whenever one of its assets changes `status`, `link` or `notes`.
- Every change is logged to `activity_events` with the actor (`auth.uid()`), the client and
  the old → new values:
  - `client.created` {name, business, phase, status_id, status_name}
  - `client.updated` {changes: {field: {from, to}}}; status changes add `from_label`/`to_label`
  - `client.deleted` {name, business}
  - `asset.updated` {asset, changes: {status|link|notes: {from, to}}}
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
  `supabase_realtime` publication)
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

**Roles** (`public.user_role`):

| Role              | Reads                          | Writes                                                                 |
| ----------------- | ------------------------------ | ---------------------------------------------------------------------- |
| `admin`           | everything                     | everything, plus `set_user_role`                                       |
| `manager`         | everything                     | everything except role changes                                         |
| `account_manager` | own clients (`assigned_am_id`) | own clients, their assets, ad tests and reports                        |
| `tech`            | own clients (none in practice) | same rules as account_manager; cannot own clients                      |
| `viewer`          | every client, like a manager   | nothing; only its own `full_name` and its own notifications' `read_at` |

Helpers (all `private`, `SECURITY DEFINER`): `can_read_all()` (active admin, manager or viewer),
`can_write()` (active and not viewer), `accessible_client_ids()` (read scope),
`writable_client_ids()` / `writable_report_ids()` (write scope). Write policies on `clients`
(insert, update), `client_assets` (update), `ad_tests`, `performance_reports` and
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
(`src/lib/client-import.ts`). Drop the mirrors and the `client_niche` enum in a later
migration once no deployed code reads them.
