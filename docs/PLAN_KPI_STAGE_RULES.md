# Plan: KPI-driven Optimize and Scale stages

Status: Planned (2026-12-02). Every decision closed; planning only, nothing implemented yet. Owner: Jesiel.

## Goal

Optimize and Scale stop being manual, empty stages. Each ads client gets a KPI target. The Hub
compares the last 7 days of performance with that target and moves the client on its own:

- Optimize to Scale when the 7-day KPI is on target.
- Scale back to Optimize when the 7-day KPI is off target.

Go live keeps one-time requirements (technical launch). Recurring work (weekly reviews and
reports) is out of scope.

## Decisions (Jesiel, 2026-12-02)

| Topic | Decision |
|---|---|
| Data source | Manual entry first, one performance report per client per day. Meta API later. |
| Consistency | 7-day aggregate: the KPI recomputed from the summed totals of the last 7 days (e.g. total spend / total leads) must be on target. One bad day alone does not decide. |
| Promote window | 7 days on target, Optimize to Scale. |
| Demote window | 7 days off target, Scale to Optimize. |
| Movement | Automatic from day one (no confirm step). |
| Configuration | Global defaults in a Settings screen, editable without code. Per-client override on the client page. |
| Missing days | Any day without a report in the window means insufficient data: no move. |
| Metrics | The KPI metric list is managed in Settings, no code needed to add one. |

## Data model (one migration, next number)

1. New table `kpi_metrics` (metric catalog, managed in Settings, no code needed to add one):
   `id`, `name` (unique, e.g. "CPL"), `numerator` and `denominator` (each one of the
   `performance_reports` base fields: spend, impressions, clicks, page views, leads, booked
   calls, sales, revenue; enum `report_field`), `multiplier` (1, or 100 for percentages),
   `direction` (`lower_is_better` or `higher_is_better`), `unit` (`money`, `ratio`,
   `percent`), `archived_at`, `sort_order`. Seeds: CPL (spend / leads, lower), Cost per booked
   call (spend / booked calls, lower), Cost per sale (spend / sales, lower), ROAS (revenue /
   spend, higher). Delete = archive, like stage requirements. A metric in use by a client
   cannot be archived.
   The seeded formulas must match section 3 of `DATA_MODEL.md` exactly, so Reports and the KPI
   rule never disagree (C11 rule: metrics are defined once, in the database).
2. `clients` gets:
   - `kpi_metric_id` (FK to `kpi_metrics`), nullable.
   - `kpi_target numeric` (> 0), nullable.
   - `kpi_promote_days int` and `kpi_demote_days int`, nullable (per-client override; null =
     use the global setting). Allowed range 1 to 60.
3. New single-row table `stage_rule_settings`: `promote_days int default 7`,
   `demote_days int default 7`, `updated_at`, `updated_by`. Managers can update; everyone can
   read. Changes write an event like other settings.
4. No new performance table. Daily entry uses `performance_reports` with
   `period = period_end` (one day). Daily values come from `private.report_day_values`, so the
   "most specific report wins" rule (section 14.2 of `DATA_MODEL.md`) still applies.

## Rule (in the database, not the UI)

`private.evaluate_client_kpi(client_id, days)` returns `value`, `target`, `status`
(`on_target`, `off_target`, `insufficient_data`, `no_target`), `days_covered`, `window_from`,
`window_to`.

- Window: the last N complete business days, ending business yesterday
  (`private.business_today() - 1`), N = client override or global setting.
- The KPI is recomputed from summed totals of the window: sum(numerator) / sum(denominator)
  x multiplier, from the client's metric in `kpi_metrics`.
- `insufficient_data` when any day in the window has no report covering it, or when the
  denominator is 0. No data is not zero: insufficient data never moves a client.
- `no_target` when `kpi_metric_id` or `kpi_target` is empty.

`private.apply_kpi_stage_rules()` moves clients:

- Client in Optimize, at least N days in the stage (`stage_entered_at`), status `on_target`
  over the promote window: move to Scale.
- Client in Scale, at least N days in the stage, status `off_target` over the demote window:
  move to Optimize.
- Paused and inactive clients are skipped.
- The move is a plain `UPDATE clients SET phase`, like the requirement auto-advance, so
  `last_update`, history and snapshots work unchanged. The `client.updated` event adds
  `automatic: true` and `trigger: {rule: 'kpi', metric, value, target, from, to}`.

When it runs:

- After any insert, update or delete on `performance_reports` (statement-level trigger, only
  for the affected clients). No daily scheduler for now (see "Daily job").

`client_overview` gets `kpi_metric_name`, `kpi_target`, `kpi_value_7d`, `kpi_status`,
`kpi_days_covered` (appended at the end so dependent views keep working).

## Screens

1. Settings, new tab "Stage rules" with two sections. Windows: promote days and demote days,
   one line explaining each. KPI metrics: list, add, rename, reorder and archive metrics
   (name, numerator, denominator, multiplier, direction, unit), with a live example of the
   formula. Managers edit; others read.
2. Client page, "KPI target" card: metric, target, optional overrides; shows the current
   7-day value, target and status (on target, off target, insufficient data, with the missing
   days listed).
3. Pipeline cards in Optimize and Scale: small badge with the 7-day value against the target.
4. Report form: a "Daily" shortcut that sets the period to a single day (yesterday by
   default).

## Stage requirements (set in Settings > Stage requirements, no code)

- Go live: Publish funnel; Install pixel and verify events; Run end-to-end test; Launch ads;
  Confirm delivery after 72h; Notify CP of launch. The existing auto-advance moves the client
  to Optimize when all are Approved.
- Optimize and Scale: no requirements. The KPI rule moves the client.

## Tests

SQL tests in `supabase/tests/kpi_stage_rules.sql`: seeded metrics match the Reports formulas; aggregate KPI per metric and direction; a new metric added through the catalog evaluates correctly; archiving a metric in use is blocked;
insufficient data with a missing day; per-client override against the global setting; promote
after N days; no promote before N days in the stage; demote from Scale; paused client skipped;
event payload; settings write restricted to managers.

## Delivery order (one phase at a time)

1. Migration: metric catalog with seeds, client columns, settings table, evaluation function, view columns, tests.
2. Rule runner: trigger on `performance_reports`, events.
3. Settings "Stage rules" tab (windows and KPI metrics).
4. Client KPI card, pipeline badge, daily report shortcut.
5. Document as section 16 of `DATA_MODEL.md`; backlog item Done. (The Go live requirements can be added in Settings today, before any of this.)

## Overlap with the backlog (checked 2026-12-02)

| Item | Overlap | How to handle |
|---|---|---|
| C6 / C16 (stage requirements, auto-advance) | Go live requirements | Already editable in Settings > Stage requirements: add the 6 Go live requirements there, no code. The existing auto-advance moves Go live to Optimize. Its trigger skips Scale, so it never fights the KPI rule. |
| C11 (Overview mirrors Reports; metrics defined once) | KPI formulas | The `kpi_metrics` seeds must reproduce the Reports formulas. Later, Reports can read its metric list from `kpi_metrics` so there is one catalog. |
| C14 (client page tabs) | KPI card | Put the KPI card in the Overview tab (and the 7-day trend in Results). No new tab. |
| C20 (report entry form) | Daily entry | Add a "Yesterday" preset to the existing presets (This week, Last week, This month, Last month, Custom). No separate daily form. |
| C21 (Today screen) | Where the status shows | Show the KPI badge on Today and on Pipeline cards for clients in Go live, Optimize and Scale. |
| C9 (Needs attention, off) | Same signal | "Off target" and "insufficient data" are natural attention reasons. When C9 is redesigned, reuse `kpi_status` instead of a second rule. |
| F1 (Meta connection) | Data source | F1 must write daily rows into `performance_reports` (or the same daily values), so the KPI rule works unchanged when manual entry stops. |
| F3 (forecasting) | Targets | Forecasting can read `kpi_target` as the goal. No change now. |
| F4 / F11 (roles and access) | Who edits | Today: managers edit Stage rules and metrics; whoever can edit the client edits its KPI target. After F4, media buyers edit only their own clients' targets. |

No item in the backlog already does this; nothing needs to be dropped.

## Daily job (decided 2026-12-02)

No scheduler for now, while the model is tested: the rule runs only when a performance report is
saved, edited or deleted. A client whose reports stop does not move until a report is saved.
Adding `pg_cron` or a Vercel Cron later only means calling the same RPC on a schedule.
