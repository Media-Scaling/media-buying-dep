# Development guide

This guide describes the minimum technical context required to change the Media
Buying Hub safely. This file is about the current application and its development workflow.

## 1. Run the application locally

Requirements:

- Node.js and npm;
- access to the Supabase project;
- the public project URL and publishable key;
- the service-role key only when testing team-management server functions.

```sh
cp .env.example .env
npm ci
npm run dev
```

Environment variables used by the application:

| Variable                                           | Runtime           | Purpose                                                              |
| -------------------------------------------------- | ----------------- | -------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`                                | browser           | Supabase project URL                                                 |
| `VITE_SUPABASE_PUBLISHABLE_KEY`                    | browser           | public API key used with RLS                                         |
| `SUPABASE_URL`                                     | server/SSR        | Supabase project URL                                                 |
| `SUPABASE_PUBLISHABLE_KEY`                         | server/SSR        | public API key used with the user's token                            |
| `SUPABASE_SERVICE_ROLE_KEY`                        | server only       | trusted team administration that bypasses RLS                        |
| `SUPABASE_PROJECT_ID` / `VITE_SUPABASE_PROJECT_ID` | platform metadata | project connection metadata when required by the hosting integration |

The service-role key must never be exposed through a `VITE_` variable, imported into a
browser bundle or committed. `.env` and `.env.*` are ignored by Git; `.env.example`
contains names only.

## 2. Architecture map

The application uses TanStack Start, React, TypeScript, React Query and Supabase.
Tailwind CSS and the components in `src/components/ui` provide the visual foundation.

```text
src/
  routes/                    file-based pages and layouts
  features/
    portfolio/               clients, progress, risk and portfolio queries
    operations/              action queue, asset checklist and ad tests
    media-buying/            performance reports and campaigns
    management/              profiles, roles and manager authorization
  components/
    app/                     shell and reusable application components
    client/                  composed client-detail sections
    ui/                      generic visual primitives
  integrations/supabase/    generated client, middleware and database types
  lib/                       infrastructure and genuinely shared rules
drizzle/migrations/          ordered, forward-only production SQL
docs/                        contracts, roadmap and technical guidance
```

Routes remain in `src/routes` because TanStack Start uses file-based routing. They should
compose domain functions and components instead of accumulating reusable data logic.
`src/routeTree.gen.ts` is generated and must not be edited manually. More routing examples
are documented in `src/routes/README.md`.

### Current navigation modules

| Module       | Current pages                                                 | Primary feature boundary                       |
| ------------ | ------------------------------------------------------------- | ---------------------------------------------- |
| Workspace    | Overview (`/dashboard`), Pipeline, Clients, Assets (`/setup`) | `features/portfolio`, `features/operations`    |
| Media buying | Ad tests (`/test-slots`), Reports                             | `features/operations`, `features/media-buying` |
| Settings     | Team & access, Client statuses, Import (`/clients/import`)    | `features/management`, `features/portfolio`    |

The action queue (`/operation`) and team performance routes still exist but are not listed in
the navigation.

### Design system

`src/styles.css` holds the Media Scaling tokens (light and dark) in an Apple-inspired system:
the system font stack (SF Pro on Apple devices, Inter elsewhere), a grey grouped background
with white surfaces (`bg-card shadow-card`, radius 16), hairline separators, a translucent
sidebar and pill buttons. Montserrat is used only for the "MEDIA SCALING" lockup. The accent is
`primary` for text and icons and `primary-fill` for filled controls. Status colors keep one
meaning each: green = approved/live, blue = sent/in progress, amber = waiting or attention,
violet = being built, grey = not started/paused. Use the shared pieces in `components/app`
(`PageBand`/`PageHeader` large-title headers, `StatCard`, `GroupedList`/`GroupedListRow`,
`SegmentedControl`, `PopUpButton`/`PillSelect` filters, `StageBar`, `AssetBar`, `EmptyState`,
`Legend`, `status-tone.ts`) instead of per-screen colors. Period screens (Overview, Clients, Reports) share
`PeriodControls` (range, Compare menu, Partner / Niche) and `usePeriodState`, which keep the
period, comparison and filters in the URL search params (`period`, `compare`, `cmpFrom`,
`cmpTo`, `partner`, `niche`; parsing in `features/media-buying/period-search.ts`). Charts are
small inline SVG components (`Sparkline`, `FunnelChart`); deltas use `MetricDelta` /
`MetricRow`, colored by `PERFORMANCE_METRICS.better`. Funnel step ratios (opt-in, booked,
close) are a division of two period totals in `features/media-buying/period-display.ts`. The theme follows the OS by default
and the theme toggle can force light or dark; it is applied by the inline script from
`components/app/theme-script.ts`.

## 3. Supabase clients and trust boundaries

There are three distinct access paths:

1. `integrations/supabase/client.ts` creates the browser client. It carries the signed-in
   user's session and is always constrained by RLS.
2. `integrations/supabase/auth-middleware.ts` creates a server-side client from the
   request's bearer token. It represents the user and remains constrained by RLS.
3. `integrations/supabase/client.server.ts` uses the service-role key and bypasses RLS.
   Use it only inside trusted server handlers after independently checking authorization.

Files in `integrations/supabase` marked as generated should not receive routine manual
formatting or refactors. A route guard or hidden navigation item is a usability measure,
not authorization. RLS, constraints and controlled RPCs remain the source of truth.

Team server functions dynamically import `client.server` inside their handlers. Preserve
this pattern: route files and `*.functions.ts` may participate in the client bundle, so a
top-level admin-client import can leak server-only code or configuration.

## 4. Domain data model

The schema starts from `drizzle/migrations/0000_baseline.sql`, followed by numbered forward
migrations. The main relationships are:

```text
profiles (role: admin | manager | account_manager | tech)
  └─ clients.assigned_am_id   internal owner (optional), used for access control
       ├─ client_assets            9 rows per client, created by trigger
       ├─ ad_tests                 idea bank and tests by awareness level
       └─ performance_reports ─ performance_report_campaigns
client_statuses (catalog; behavior Active | Onboarding | Paused | Churn)
client_partners, niches (catalogs; clients.client_partner_id, clients.niche_id)
operational_groups ─ operational_group_memberships
activity_events ─ notifications
```

`clients.client_partner_id` points at the Client Partner (CP) in the admin-managed list
`client_partners` (migration `0007`). CPs are not app users and never sign in; every screen
that shows or filters by "Client Partner" uses this field (name: `client_overview.client_partner`),
never `assigned_am_id`. `clients.client_partner` (text) and `clients.niche` (enum) are
deprecated mirrors, dropped by migration `0010`: never read or write them (the generated
types no longer have them); see [DATA_MODEL.md](DATA_MODEL.md) section 9.

`clients.phase` holds the 7 delivery stages (Onboarding, Build, Approval, Editing, Go live,
Optimize, Scale) plus Paused. Paused and Churn statuses are inactive and stay out of every
indicator. Report and ad-test metrics store spend, impressions, clicks, leads and booked
calls (reports also page views, sales and revenue since `0008`); CTR, CPC, CPL, cost per
booked call, connect rate, cost per sale and ROAS are generated columns.

`activity_events` deliberately keeps UUIDs without foreign keys so audit history survives
deletion of a user or client. It is immutable to authenticated application users and is
written by controlled triggers.

Database views (all `security_invoker`). Every client indicator is defined once, in
`client_overview`; see [DATA_MODEL.md](DATA_MODEL.md) for each rule:

- `client_overview`: the canonical per-client read model (stage, assets, VSL recorded,
  paused/inactive, ads live, stalled, needs attention, risk score, month to date);
- `portfolio_performance_month_to_date`: portfolio totals and blended metrics over active clients;
- `client_performance_month_to_date`: month to date per client, each day counted once;
- period RPCs (`0008`): `performance_summary`, `performance_by_client`, `performance_series`
  and `pipeline_series` for any date range and comparison period; hooks in
  `features/media-buying/queries.ts` and `features/portfolio/queries.ts`, shapes in
  `features/media-buying/performance-model.ts`, presets in `lib/compare-periods.ts`;
- `am_operation_overview`: manager-only aggregate per internal owner, with `client_partners`;
- `operational_group_portfolio`: group-to-client mapping;
- `client_progress`, `client_risk_overview`: deprecated projections of `client_overview`,
  dropped by migration `0004`.

Clients are identified by name + business (`clients_identity_unique`). Manual creation and
CSV import both rely on that database constraint.

## 5. Authorization model

Every application user has a row in `profiles`. A new user starts as an Account Manager;
only another active manager may change roles. An inactive profile has no operational
access.

| Capability                        | Manager                           | Assigned AM                      | Other AM            | Inactive user |
| --------------------------------- | --------------------------------- | -------------------------------- | ------------------- | ------------- |
| Read a client                     | yes                               | yes                              | no                  | no            |
| Create a client                   | yes                               | yes, assigned to self            | no cross-assignment | no            |
| Update a client                   | yes                               | yes, without reassigning         | no                  | no            |
| Delete a client                   | yes                               | no                               | no                  | no            |
| Read/write child operational data | yes                               | yes for own client               | no                  | no            |
| Manage roles and account state    | yes, except own protected actions | no                               | no                  | no            |
| Read global operation view        | yes                               | no                               | no                  | no            |
| Read activity events              | global                            | own portfolio or directed events | no                  | no            |

RLS helpers live in the non-exposed `private` schema: `private.is_active_user()`,
`private.is_manager()`, `private.accessible_client_ids()` and
`private.accessible_report_ids()`. On `public.clients` itself, use the row's
`assigned_am_id` directly in policies; a helper that queries the same table breaks
`INSERT ... RETURNING` for a newly inserted row. The first profile ever created becomes the
bootstrap administrator.

The UI-level manager guard in `features/management/authorization.ts` improves navigation,
but every protected read or mutation still needs database or server authorization.

## 6. Application conventions

### Queries and cache keys

- Put reusable reads in the matching `features/<domain>/queries.ts` file.
- Define cache keys in that domain's `query-keys.ts`; they are gathered in the single
  factory `src/features/query-keys.ts`.
- Read client indicators from `client_overview` (`useClientOverview`, `useClientsData`,
  `useClientOverviewRow`); never recompute a rule in TypeScript.
- Keep keys hierarchical so a mutation can invalidate a record, list or domain aggregate
  deliberately.
- Do not add unrelated queries to a central utility file.

### Mutations

- Database constraints and RLS validate the final write.
- Use `runWrite` for ordinary writes that only need consistent toast/error handling.
- Translate known database errors into specific user messages; preserve unexpected
  Supabase messages for diagnosis.
- After every successful write call `invalidateAfterWrite(queryClient, source)` from
  `src/features/data-sync.ts`; add a new screen's cache root to `INVALIDATION_MAP`.
- Use an RPC or server function when a write must be transactional, privileged or shared
  by multiple entry points.

### Routes and components

- A route owns URL params, page composition and route-specific loading states.
- Put reusable business behavior in its feature domain.
- Put generic visual primitives in `components/ui` only when they are domain-independent.
- Do not duplicate authorization rules in components.

### Database types

`integrations/supabase/types.ts` describes the current Supabase schema. After changing
the production schema, regenerate the file with the project's approved Supabase workflow
or update it from generated output and validate it against the real schema. Do not invent
table or column names from the roadmap.

## 7. Forward-only migration workflow

Published Git history must never be rebased, amended,
squashed or force-pushed.

For every database change:

1. Audit the real production tables, columns, constraints, functions and policies.
2. Create the next numbered SQL file in `drizzle/migrations`; never edit an applied file.
3. Prefer an additive change that the currently published app can tolerate.
4. Wrap atomic work in `BEGIN`/`COMMIT` and make grants, RLS and function privileges
   explicit.
5. Add read-only verification queries at the end when they help prove the migration.
6. Apply the migration through the approved Supabase SQL workflow.
7. Check counts, constraints, triggers and privileges before publishing dependent code.
8. Synchronize `integrations/supabase/types.ts`.
9. Commit the migration, types and compatible application changes together when their
   deployment order permits it.
10. Push normally to `main`.
11. Run smoke tests with every affected role.

If a correction is required after publication, create a new forward migration. A rollback
is also a new migration that logically reverses the change; it is never a rewrite of Git or
an old SQL file.

## 8. Validation commands

Run the checks relevant to the change:

```sh
npm run typecheck
npm run test:client-import
npm run test:query-keys
npm run lint:files -- path/to/changed-file.ts path/to/changed-file.tsx
npm run build
```

The full `npm run lint` scans generated and legacy files and may expose pre-existing
formatting debt. Do not mass-format the repository as part of an unrelated feature. Lint
every changed TypeScript file and treat new failures as blockers.

Database changes also require direct smoke tests. At minimum, exercise:

- an active manager;
- the assigned AM;
- another AM who knows the target UUID;
- an inactive user when account-state rules changed;
- success, forbidden access, duplicate input and idempotent repetition where applicable.

## 9. Release checklist

- Confirm `git status` contains only intended files.
- Re-read the diff for secrets, real identifiers and unrelated formatting.
- Run typecheck, focused tests, targeted lint and production build.
- Apply and verify migrations in the documented order.
- Validate desktop and mobile behavior for UI changes.
- Validate loading, empty, error and expired-session states.
- Smoke-test manager and AM permissions through the API, not only hidden UI controls.
- Commit without rewriting published history.
- After deployment, repeat the critical happy path in the published application.

## 10. Where to start a change

| Change                       | First place to inspect                                    |
| ---------------------------- | --------------------------------------------------------- |
| Client list/detail/import    | `features/portfolio` and `routes/_authenticated/clients*` |
| Assets or ad tests           | `features/operations` and matching client component       |
| Reports or campaigns         | `features/media-buying`                                   |
| Team, roles or manager pages | `features/management` and `lib/team.functions.ts`         |
| Navigation/module shell      | `components/app/app-navigation-config.ts`                 |
| Schema, policies or triggers | ordered files in `drizzle/migrations`                     |
| CSV contract                 | `docs/CLIENT_IMPORT_SCHEMA.md` and `lib/client-import.ts` |

Before implementing a planned feature, confirm the production schema again. The roadmap
describes intended design and is not proof that a table or column already exists.
