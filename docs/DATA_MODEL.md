# Data model: one source of truth

Every piece of client data lives in exactly one column, and every indicator is computed
in exactly one place, the database. Screens and reports only render those values.
The audit that led here is in [DATA_AUDIT.md](DATA_AUDIT.md).

## 1. Where each piece of data lives

| Data                                         | Single home                                                       | Notes                                                                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Stage / phase                                | `clients.phase`                                                   | 7 delivery stages + `Paused`                                                                                                           |
| Status                                       | `clients.status_id` → `client_statuses`                           | Name, color and behavior come from the catalog. `clients.status` is a legacy mirror kept only until `0004` drops it; nothing reads it. |
| Client Partner                               | `clients.client_partner` (free text)                              | `assigned_am_id` is the internal owner for access control, never shown as CP                                                           |
| Next step, missing from client, links, notes | `clients.*`                                                       |                                                                                                                                        |
| Asset statuses and links                     | `client_assets` (9 rows per client)                               | `status`, `link`, `notes`                                                                                                              |
| Last update                                  | `clients.last_update`                                             | Written only by triggers (section 4)                                                                                                   |
| Performance                                  | `performance_reports`, `performance_report_campaigns`, `ad_tests` | Ratios are generated columns                                                                                                           |
| History                                      | `activity_events`                                                 | Immutable, written only by triggers/RPCs                                                                                               |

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
  `client_assets`, `ad_tests`, `performance_reports`, `client_statuses`, `team`), every cache
  root that shows that data. Every write calls `invalidateAfterWrite(queryClient, source)`
  from `src/features/data-sync.ts`. `test:query-keys` checks that an asset change reaches the
  Overview/Pipeline/list/grid, the client page, its Activity and Assets tabs.
- **Realtime**: `useRealtimeSync()` (mounted in the authenticated layout) subscribes to
  Supabase `postgres_changes` on `clients`, `client_assets`, `ad_tests`,
  `performance_reports` and `client_statuses` (all in the `supabase_realtime` publication)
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

## 7. Pending: `0004`

`drizzle/migrations/0004_drop_status_duplicate.sql` drops `clients.status`, the trigger that
mirrored it and the compatibility views `client_progress` / `client_risk_overview`. Apply it
only after the app version that reads `client_overview` is deployed (the previous app still
reads those objects). It refuses to run if any row's `status` disagrees with its catalog
entry.
