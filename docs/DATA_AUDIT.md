# Data audit (Phase A, 2026-11-21)

Read-only audit of where every screen gets its data and where each rule is computed,
done before the consolidation in migrations `0002`–`0004`. The resolution of each
finding is in the last column; the resulting model is documented in
[DATA_MODEL.md](DATA_MODEL.md).

Live state at audit time: 9 clients, 81 assets, 0 reports, 0 ad tests, 2 activity
events (role changes only), DB timezone UTC, no table in the `supabase_realtime`
publication, React Query with default options (no global `staleTime`).

## 1. Screen → data source map (before)

| Screen                                 | Reads                                                              | Client-side rules                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Overview (`/dashboard`)                | `client_risk_overview`, `client_assets` (all rows, pivoted in TS)  | in pipeline, paused, ads live, building, VSL recorded, stage distribution, needs attention (`overview-model.ts`)             |
| Pipeline                               | `client_risk_overview`                                             | same helpers as Overview (column, paused, ads live, attention flag per card)                                                 |
| Clients list                           | `clients` + `client_progress`                                      | active filter (`isInactiveStatus(client.status)`), avg % assets, ads live (`phase in Go live/Optimize/Scale`), "not started" |
| Client detail band                     | `clients` (by id), `client_assets`, `ad_tests`                     | stage via `stageNumber()` in TS, approved / not approved counted from asset rows, live tests counted from test rows          |
| Client → Assets tab                    | `client_assets`                                                    | approved / not approved counted again                                                                                        |
| Client → Performance                   | `performance_reports`, `client_performance_month_to_date`          | day-owner rule mirrored in TS (`reportDayOwners`), CTR/CPC/CPL preview mirrored in TS                                        |
| Client → Activity                      | `activity_events` filtered to assignment types                     | only assignment events shown; phase events written but never displayed; no field or asset history exists                     |
| Assets grid (`/setup`)                 | `clients` + `client_progress` + `client_assets`                    | `summarizeAssets` recounts approved / not approved / not started; paused = `phase = Paused or status = Paused`               |
| Ad tests                               | `ad_tests` + `clients(name)`                                       | backlog rule                                                                                                                 |
| Reports                                | `clients` + `client_progress` + `client_performance_month_to_date` | active filter, portfolio totals and **blended CPL computed in TS**                                                           |
| Settings → Client statuses             | `client_statuses`, `clients`                                       | usage count per status                                                                                                       |
| Hidden: Action queue, Team performance | `client_risk_overview`, `am_operation_overview`                    | second "needs action" rule set (`account-operation.ts`), `STALE_DAYS = 14`                                                   |

## 2. Duplicated data

| #   | Duplication                                                                                                                | Evidence                                                                                                                                                                             | Resolution                                                                                                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | `clients.status` (enum) vs `clients.status_id` (catalog FK)                                                                | Two writable fields kept in sync by `sync_client_status_catalog`; writing either one silently rewrites the other. All 9 rows consistent at audit.                                    | `status_id` is canonical. Behavior is derived from the catalog in the views (`status_behavior`). App code stops reading `clients.status`; `import_clients` writes `status_id`. Column drop prepared in `0004` (applied after deploy). |
| D2  | "Paused" lives in two places: `phase = 'Paused'` and status behavior `Paused`                                              | Live data: 2 clients `status Onboarding + phase Paused`, 2 clients `Paused + Paused`. The views treated the first two as active (risk, counts), the Overview treated them as paused. | One derived flag `is_paused = phase Paused OR behavior Paused`, used by every view and screen. The data itself is untouched (see "needs decision").                                                                                   |
| D3  | Asset counts stored nowhere but recomputed in 5 places (view, detail band, assets tab, assets grid, overview VSL pivot)    | `client_progress`, `clients.$clientId.tsx`, `client-setup.tsx`, `summarizeAssets`, `dashboard.tsx`                                                                                   | Counted once in `client_overview` (`assets_done`, `assets_sent`, `assets_not_approved`, `assets_not_started`, `vsl_recorded`). TS keeps only the per-cell pivot.                                                                      |
| D4  | Client Partner text vs `assigned_am_id` owner                                                                              | Already resolved by `0001` (CP is free text; owner is access control only).                                                                                                          | No change.                                                                                                                                                                                                                            |
| D5  | `client_progress` and `client_risk_overview` both expose stage and asset counts, and the list/overview read different ones |                                                                                                                                                                                      | One canonical view `client_overview`; the two old views become thin compatibility projections of it and are dropped in `0004`.                                                                                                        |

## 3. Rules computed in more than one place

| Rule                                | Places (before)                                                                                                                                                                                                                                                 | Disagreement                                                    | Resolution                                                                                                                                                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage n/7                           | `client_progress` (SQL), `stageNumber()` (TS, detail page, `emptyProgress`)                                                                                                                                                                                     | none today, two code paths                                      | `client_overview.stage_number`; detail page reads the view.                                                                                                                                                                   |
| Assets approved of 9                | see D3                                                                                                                                                                                                                                                          | none today                                                      | `assets_done / assets_total`, `assets_pct`                                                                                                                                                                                    |
| VSL recorded                        | `dashboard.tsx` pivot of all asset rows                                                                                                                                                                                                                         | only on Overview                                                | `client_overview.vsl_recorded`                                                                                                                                                                                                |
| Ads live                            | `isAdsLive` (stage ≥ 5 and not paused), clients list (phase in live list, status-active only), `am_operation_overview.clients_live` (phase in live list, status-active only), `isLivePhase`                                                                     | phase-Paused clients with Onboarding status counted differently | `client_overview.ads_live = stage_number ≥ 5 AND NOT is_inactive`                                                                                                                                                             |
| Stalled                             | Overview 7 days (`OVERVIEW_STALL_DAYS`), action queue / team page 14 days (`STALE_DAYS`), views 14 (`clients_stale`) and 7/14 risk weights                                                                                                                      | **7 vs 14 days**                                                | `is_stalled = days_since_update ≥ 7` everywhere                                                                                                                                                                               |
| Days since update                   | `current_date - last_update::date` in UTC                                                                                                                                                                                                                       | flips at 00:00 UTC (evening in the US)                          | business-calendar days in the app timezone                                                                                                                                                                                    |
| Needs attention                     | `attentionReasons` (Overview/Pipeline: waiting on client, next step waiting, not approved, stalled 7d), `needsActionReasons` (queue: not approved, missing info, onboarding form, no report, next step missing, stale 14d), `risk_score` (SQL, its own weights) | **three different lists**                                       | One SQL definition: `attention_reasons text[]`, `needs_attention`, and `risk_score` computed from the same reasons. TS only maps reason keys to labels.                                                                       |
| Inactive                            | `isInactiveStatus(status)` (Paused/Churn status only) in TS and views                                                                                                                                                                                           | ignores phase Paused                                            | `is_inactive = is_paused OR is_churned`                                                                                                                                                                                       |
| In pipeline / building              | Overview (`status <> Churn`), list indicators (`not inactive`)                                                                                                                                                                                                  | different denominators, both legitimate                         | Two named flags: `in_pipeline` (not churned) and `is_inactive`; `is_building = in_pipeline AND NOT is_paused AND NOT ads_live`                                                                                                |
| CPL, CPC, CTR, cost per booked call | generated columns (reports, campaigns, ad tests), MTD view, TS preview, **Reports blended CPL in TS** (unrounded)                                                                                                                                               | blended CPL rounding differs                                    | Per-row: generated columns. Per client MTD: `client_performance_month_to_date`. Portfolio: new view `portfolio_performance_month_to_date`. TS preview is kept only for the unsaved form and mirrors the SQL formula (tested). |
| Report period / month to date       | MTD view uses `current_date` (UTC); form default `todayDateInput()` uses the browser timezone                                                                                                                                                                   | month flips at different moments                                | `private.business_today()` (app timezone) in SQL, `todayDateInput()` uses the same timezone                                                                                                                                   |

## 4. Dates

- Columns are `timestamptz` (events, `last_update`, `created_at`, `updated_at`,
  `status_changed_at`) or `date` (report periods, ad-test dates). Good.
- `last_update` was touched only by phase/status/next step/missing/onboarding form and by
  asset **status** changes; asset link/notes and every other client field did not count.
- Calendar computations used the DB session timezone (UTC) while the UI used the browser's.
- Display: `formatDateTime` uses the viewer's local time (correct); `formatDate` shows
  date-only values in UTC to avoid day shifts (correct).

## 5. History

- Only assignment, phase, role and group events were logged. Field edits (next step,
  missing from client, status, links…) and asset changes (status, link, notes) left no
  trace. The Activity tab showed assignment events only.

## 6. Cache keys and invalidation (before)

- Keys were split by domain (`portfolio`, `operations`, `media-buying`, `client-statuses`,
  `management`, `notifications`) and every mutation picked its own subset by hand:

| Mutation                                | Missed keys                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| Asset status/link (client page or grid) | Reports, assignment/activity history, month-to-date                           |
| Client form save                        | assets grid (`setupSummary` paused dimming), activity of assets, reports list |
| Bulk status change (clients list)       | `operations.*` (assets grid), reports                                         |
| Ad test add/edit/delete                 | client list, client detail band (`portfolio.client`)                          |
| Report save                             | client list / detail                                                          |
| Status catalog edit                     | assets grid, reports                                                          |
| Client delete / create / import         | reports month-to-date                                                         |

- No realtime: a second open tab never refreshed until a focus refetch.

## 7. Other findings

- `trg_capture_client_phase_event` wrote `client.phase_changed`, which no screen read.
- `import_clients` wrote `clients.status` directly (second writer of D1).
- `client_statuses` behavior changes cascaded into `clients.status` through a trigger only
  because of D1.
