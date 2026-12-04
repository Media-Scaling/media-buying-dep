# Media Buying Hub

Internal platform of the Media Scaling Media Buying department: ad clients, assets, pipeline, results and reports. Owner: Jesiel Marins.

- Stack, branches, commits, versions and pre-push checks: `CONTRIBUTING.md`.
- Data model and business rules (views, stages, "needs attention"): `docs/DATA_MODEL.md`. Business rules live in the database, not in the UI.
- Production: https://media-buying-dep-media-scaling.vercel.app (Vercel, deploys on every push to `main`). Supabase `xbixyeviiivzfbtbswsk`.
- Login: Google, @mediascaling.com accounts only; first-time users are `viewer` (read-only).
- UI in English (leadership is American). No italics in text.
- **All system documentation must be in English** (this file, `docs/`, README, code comments, commit messages). Anything still in Portuguese gets translated the next time that file is touched, not in a separate pass.
- **Every commit gets a version** (`v1.0.000`, `v1.0.001`, …) at the start of its title (`v1.0.006 docs: ...`), in the footer `Version: vX.Y.ZZZ` and as an annotated git tag. Rules in `CONTRIBUTING.md`.
- Work on **one backlog item at a time** (see "Working rule"). Commit, push, deploy and destructive database changes only with Jesiel's OK.

## Backlog

Single source of what is left to do in the Hub. Every agent working here reads this section before starting and updates it when done: change the status and add the date and version. A new item takes the next number in its list (C for a fix, F for a new feature), without renumbering the others, and goes into the open list of its track at the position Jesiel decides.

Fixes (C) correct or improve what already exists. Features (F) add something new. The two tracks never mix in one delivery.

Status: `Idea` (recorded, not defined) · `To define` (needs Jesiel's decision before coding) · `Planned` (defined, ready to pick up) · `In progress` · `Done` (date + version).

### Working rule (2026-12-02)
- One item at a time across the whole Hub: only one item is `In progress`, fix or feature. Finish it (Done, with date and version) before starting the next.
- The next item is the top open item of the track Jesiel picks. Order changes only by Jesiel's decision.
- Current item: none (last delivered: C22, v1.0.017). Sequence decided 2026-12-02: F4, then C7, then F13, then F14, then F12. CP-facing items get higher priority.

### Fixes: open, in order
| Order | # | Item | Status | Notes |
|---|---|---|---|---|
| 1 | C7 | One Users screen for everyone in the system; whether a user is a CP or anything else comes from the role or title assigned to them | To define | Added 2026-11-30. The type is `profiles.role` (decided 2026-11-30), not the job title. Decided 2026-12-01: a client's Client Partner points to a user with role `client_partner`; the separate CP name list (`client_partners`, Settings > Client lists) goes away (table dropped in C10). Needs the `client_partner` role from F4 first. |
| 2 | C9 | Redesign the Needs attention logic | To define | Added 2026-11-30. Turned off in 0013; the previous rules are kept in `docs/DATA_MODEL.md` as a starting point. Decided 2026-12-01: stays off for now. |
| 3 | C10 | Database cleanup sprint | To define | Added 2026-11-30. Drop the columns the UI no longer uses: `clients.close_model` (and enum), `clients.crm`, `clients.next_step`, `clients.missing_from_client`, `clients.notes`, and the disabled attention columns once C9 is decided. Destructive: needs Jesiel's OK. Decided 2026-12-01: not now; fixes first. |

### Features: open, in order
| Order | # | Item | Status | Notes |
|---|---|---|---|---|
| 1 | F4 | User hierarchy | Planned | Roles decided 2026-11-30, and no others: `admin` (full access; Logan, Vince), `manager` (every management position in the company; Kam, who manages the CPs), `media_buyer` (manages only their own clients and sees no other clients' data), `client_partner` (CPs who are not managers), `viewer` (new user with nothing assigned yet; transitional). Today's roles are admin, manager, account_manager, tech, viewer: `account_manager` becomes `media_buyer` and `tech` goes away, so existing users need a migration. Media buyer isolation needs RLS changes. Per-role access is set in F11. |
| 2 | F13 | Expected launch date per client, with Overdue flag | Planned | Added 2026-12-02 (Kam, CP x Ads sync). Plan in `docs/PLAN_LAUNCH_DATE_AND_CLAUDE_CONNECTOR.md`. Ready = Go live complete; no free text; CP sets the date on create, only media buyers change it; Hub only warns. Needs F4. Order decided 2026-12-02. |
| 3 | F14 | Claude connector (MCP) for CPs: create clients, see status and results, edit client data | Planned | Added 2026-12-02. Plan in `docs/PLAN_LAUNCH_DATE_AND_CLAUDE_CONNECTOR.md`. Each CP signs in with their own Hub user; sees only their own clients. Needs F4 and C7. Order decided 2026-12-02. |
| 4 | F12 | KPI-driven Optimize and Scale stages | Planned | Added 2026-12-02. Plan and decisions in `docs/PLAN_KPI_STAGE_RULES.md`: per-client KPI target, metric catalog and windows editable in Settings, 7-day aggregate from daily reports, automatic move Optimize to Scale and back, runs on report save (no scheduler yet). |
| 5 | F11 | Settings menu to set what each user type can access | To define | Added 2026-11-30. Screen for the rules defined in F4; do after F4. |
| 6 | F1 | Automatic Meta connection (live campaign data) | Idea | Depends on the new Meta BM and on client accounts being in it. Base for F2 and F3. |
| 7 | F3 | Results forecasting + assumptions calculator | Idea | Funnel forecast from budget and rates (CPL, show-up, close). |
| 8 | F2 | CPs see funnel data (GHL + Meta) in real time | Idea | Jesiel promised leadership to open the Hub to the whole company, mainly CPs. Depends on F1, a GHL integration and F4. |
| 9 | F10 | Design the client offboarding process | To define | Logan asked (2026-11-24) together with publishing funnels in MS GHL sub-accounts. Process first, then screen. |
| 10 | F6 | Section with the department flow (mindmap style) so CPs understand how paid media works | Idea | |
| 11 | F7 | Academy page for CPs to study and ask Paid Ads questions | Idea | May contain F6. |

### Fixes: done
| # | Item | Status | Notes |
|---|---|---|---|
| C1 | Design review of every screen (phase 4) | Done 2026-12-01 (v1.0.016) | Visual reference in `C:\Projetos\Media Scaling\contexto\design-media-buying-hub.md`. Approved 2026-12-01 (mock https://claude.ai/artifact/Ya8YQsP2h18hyrz6wQmb9M): one layout standard for every screen (24px between page sections, 12px section title to content, 3 heading levels, one card, list row, table, filter row and stat grid); visual only, no logic changes. |
| C2 | Clicking a client name in the Clients list scrolls the page to the top | Done 2026-11-25 (v1.0.001) | Opening/closing the inspector no longer resets scroll. |
| C3 | No free text in the client process: the flow is the fixed, linear stage sequence | Done 2026-11-30 (v1.0.008) | Decided 2026-11-30: Next step, Missing from client and Notes leave the UI (no per-stage options, no "waiting on client" flag). Columns stay in the database until C10. Needs attention turned off entirely (migration 0013) until C9. |
| C4 | Close Model as an option menu (like Niche) | Done 2026-11-30 (v1.0.007) | List: Application, Webinar, VSL, Challenge, Workshop, DM / Chat (replaces 1 Call / 2 Calls). Managed in Settings > Client lists. Migration 0012. Old `clients.close_model` column still to drop (destructive, needs OK). |
| C5 | CRM as an option menu (like Niche) | Done 2026-11-30 (v1.0.007) | List: GoHighLevel, HubSpot, Salesforce, Close. Managed in Settings > Client lists. Migration 0012. Old `clients.crm` column still to drop (destructive, needs OK). |
| C6 | Asset stages as an option menu (like Niche), and these stages define the process phases | Done 2026-12-01 (v1.0.010) | Decided 2026-11-30: requirements per stage managed in Settings (add, rename, delete = archive, reorder); the 9 assets become requirements (Onboarding: Ad account, iClosed; Build: Intro deck, Landing + TY page, VSL script, Emails; Editing: VSL recorded, TY video, Ad creatives); same 5 statuses; a new requirement reaches all clients; the client auto-advances one stage when every requirement of the current stage is Approved; stages without requirements advance manually. Clarified 2026-11-30: review where each client phase on the Assets screen comes from, and make phases modular: admins add and remove the requirements/tasks of each phase (e.g. Build needs Intro deck and Pages). May lead to a full process review (7 stages, `client_overview` rules). |
| C8 | Clients tab: column header spacing is too tight | Done 2026-11-30 (v1.0.009) | Added 2026-11-30. Can go in with C1. |
| C11 | Overview becomes a management dashboard that mirrors Reports | Done 2026-12-01 (v1.0.011) | Added 2026-11-30. Metrics: new clients (onboarding started < 30 days), new clients (started < 120 days), total active clients, funnel of all clients, ad spend, revenue, ROAS; keep the current Overview filters; propose other useful indicators. Metrics are defined once in Reports (database) and Overview only mirrors them: no separate metrics or menus per screen. Decided 2026-12-01: "new" counts from the day the client entered Onboarding (both 30 and 120 days); revenue = the client's own sales revenue; default period = current month. Extra indicators (2026-12-01): only sales and results, no ad metrics for now: sales, close rate, cost per sale (CAC). Funnel = sales funnel summed over all clients (leads, booked calls, sales). |
| C12 | Remove the Website Platform field | Done 2026-11-30 (v1.0.009) | Added 2026-11-30. UI only; column `clients.website_platform` goes in C10. |
| C13 | Reports: the column header row spacing is broken | Done 2026-11-30 (v1.0.009) | Added 2026-11-30. Do with C8. |
| C14 | Redesign the client profile and new client pages (too generic, "AI slop") | Done 2026-12-01 (v1.0.015) | Added 2026-11-30. Approved 2026-12-01 (mock https://claude.ai/artifact/YKfhBFJ8AJkr3v5zTAxJ8c): client page = clean header (name, company, offer, niche, status), stage track with one meta line, tabs Overview / Requirements / Ad tests / Results / Activity; Overview = open requirements of the current stage, this month's results, ad tests on the left, grouped detail rows edited in place on the right. New client = 4 required fields (Name, Company, Client Partner, Offer), the rest under "More details", Import CSV link. |
| C15 | Reports builder logic breaks with multiple overlapping entries | Done 2026-12-01 (v1.0.011) | Added 2026-11-30. No client results entered yet; review the logic for combining overlapping report periods (today: each day counts once, the most specific report wins) together with C11. Decided 2026-12-01: keep "most specific wins". Fixed in 0015: a longer report only adds what shorter reports inside it do not cover, field by field (no double counting, empty fields no longer erase data). |
| C16 | Pipeline does not show the completed steps of the client's current stage | Done 2026-12-01 (v1.0.010) | Added 2026-11-30. Depends on how C6 defines the steps of each stage. |
| C17 | Ad tests use the shared client base | Done 2026-12-01 (v1.0.013) | Added 2026-11-30. Each activated test has a client field; the test shows on that client's profile. No duplicated client data. Decided 2026-12-01: one client per test run; after a test ends it can be restarted for another client, keeping the results history of each run; tests can also be created from the client profile. |
| C18 | No way to reach /operation and /team-performance from the UI | Done 2026-11-30 (v1.0.009) | Added 2026-11-30. Add them to the sidebar now; the full sidebar reorganization stays in F5. |
| C19 | Report form fields auto-format in US style while typing | Done 2026-12-01 (v1.0.012) | Added 2026-12-01. Money `$3,100.00`, numbers `1,200`, percent `12.5%`, dates `MM/DD/YYYY`. |
| C20 | Review the report entry: form layout and how the numbers combine | Done 2026-12-01 (v1.0.012) | Added 2026-12-01. Approved 2026-12-01: one column; period presets (This week, Last week, This month, Last month, Custom); fields in two blocks, Ads and Sales, with live calculated rates; no side panel; a short notice under the dates when the period matches a saved report (replaces it, nothing added) or sits inside one (this report counts on its days, the longer one only on the others). Overlap rule stays "most specific wins". |
| C21 | Daily management screen and sidebar with submenus | Done 2026-12-01 (v1.0.012) | Approved 2026-12-01 (replaces the F5 tabs): app opens on Today (every client, CP, stage, progress n/m, open requirements of the current stage with status, days in stage, last update; stage cards filter, CP filter, only-open toggle). Sidebar: Today; Clients (Pipeline, All clients, Requirements, Add client + Import); Ad tests; Reports (Overview, By client, By Client Partner); Settings (Team & access, Stage requirements, Client statuses, Client lists). Queue is retired. |
| C22 | The app is slow in production | Done 2026-12-02 (v1.0.017) | Added 2026-12-01. Database is fast (app queries 1-60ms). Cause in the front: every navigation made 4 serial round trips to Supabase (us-east-1) before opening the screen (getUser + profile in the /_authenticated guard, again in each capability guard), and React Query had no staleTime, so every screen refetched everything on mount and on window focus. Fix: session and profile checked once a minute and shared by the guards (`session-access.ts`); 30s staleTime (writes and realtime still invalidate at once). Round 2: guards verify with `getClaims()` (local JWT check) and reuse the cached check, refreshing it in the background (only a cold load waits, one parallel round trip) and seeding the current profile; client page starts from the cached list row and loads its tabs in parallel; Overview no longer waits for client_overview; hover preload with route loaders (`route-prefetch.ts`); saves are optimistic (client fields, bulk status, requirements, ad test runs) and no longer wait for the refetch of every screen; realtime echoes of this tab's own writes are skipped (`sync-echo.ts`); profile poll 2 min, bell 1 min, both paused in background tabs. Fix 2026-12-02 for statement timeouts when saving several things in a row: writes go one at a time (`lib/write-queue.ts`) and the post-write refetch runs once, 500ms after the last write of a burst and after the queued writes land (`data-sync.ts`). |

### Features: done
| # | Item | Status | Notes |
|---|---|---|---|
| F5 | Reorganize the sidebar (platform sections) | Done 2026-12-01 (v1.0.010) | Approved 2026-11-30: 6 items, secondary screens become tabs. Overview; Pipeline (Board, Queue); Clients (List, Assets, Import button); Ad tests; Reports (Clients, Team); Settings (Team & access, Stage requirements, Client statuses, Client lists). Old URLs keep working. |
| F8 | Users edit their own profile | Done 2026-11-25 (v1.0.002, v1.0.003) | Account page: picture (`avatars` bucket), name, job title, phone. Migration 0011. |
| F9 | Deactivate a user and transfer their clients | Done 2026-11-25 (v1.0.002, v1.0.004) | Team: "Transfer clients" without deactivating, per-client split on offboarding; viewers/tech can no longer receive a portfolio. Migration 0011. |
