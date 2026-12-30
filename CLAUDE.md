# Media Buying Hub

Internal platform of the Media Scaling Media Buying department: ad clients, assets, pipeline, results and reports. Owner: Jesiel Marins.

- Stack, branches, commits, versions and pre-push checks: `CONTRIBUTING.md`.
- Data model and business rules (views, stages, "needs attention"): `docs/DATA_MODEL.md`. Business rules live in the database, not in the UI.
- Production: https://media-buying-dep-media-scaling.vercel.app (Vercel, deploys on every push to `main`). Supabase `xbixyeviiivzfbtbswsk`.
- Login: Google, @mediascaling.com accounts only; first-time users are `viewer` (read-only).
- UI in English (leadership is American). No italics in text.
- **All system documentation must be in English** (this file, `docs/`, README, code comments, commit messages). Anything still in Portuguese gets translated the next time that file is touched, not in a separate pass.
- **Every release gets a SemVer version** (`vMAJOR.MINOR.PATCH`): a feature release bumps MINOR, a fix release bumps PATCH. Rules in `CONTRIBUTING.md` (Versions).
- Work on **one release at a time** (see "How it works" in the Backlog). Commit, push, deploy and destructive database changes only with Jesiel's OK.

## Backlog

Single source of what is left to do in the Hub. Every agent working here reads this section before starting and updates it when a release ships.

### How it works (decided 2026-12-04)
- Work is grouped into **releases**. A release packs similar items (one theme) and ships as one version.
- Two tracks that never mix: **feature releases** (something new) and **fix releases** (correct or improve what exists).
- One release in progress at a time across the Hub. Finish it (shipped, with version and date) before starting the next. The next release is the top one of the track Jesiel picks; only Jesiel changes the order.
- Versions follow SemVer and are given when the release ships: a feature release bumps MINOR (`v1.1.0`), a fix release bumps PATCH (`v1.1.1`), MAJOR only when Jesiel decides. Details in `CONTRIBUTING.md`.
- Items have no codes: each release lists its items as plain checklist lines. Old codes (C1, F4, ...) appear only in the history below, to match old commits and docs.
- New requests go into an existing release of the same theme, or into a new release at the position Jesiel decides.

Release status: `Idea` (recorded, not defined) · `To define` (needs Jesiel's decisions) · `Planned` (ready to start) · `In progress` · `Shipped` (version + date).

Current release: none. Last shipped: v1.7.1 (2026-12-29, Meta access message). Next: Jesiel picks.

### Feature releases, in order
| Order | Release | Status | Items | Notes |
|---|---|---|---|---|
| 1 | Role permissions screen | To define | - Settings screen to set what each role can access | Split from Roles and access on 2026-12-04. Until then the rules live in the database. Was F11. |
| 2 | KPI-driven Optimize and Scale | Planned | - Per-client KPI target<br>- Metric catalog and windows editable in Settings<br>- 7-day aggregate from daily reports<br>- Automatic move Optimize to Scale and back, on report save | Added 2026-12-02. Plan and decisions in `docs/PLAN_KPI_STAGE_RULES.md`. No scheduler yet. Was F12. |
| 3 | Live funnel data | Planned | - Leadsie fills in the client's Ad account ID (link per client)<br>- Meta App Review<br>- GHL data: booked calls and sales outside the site<br>- Results forecast and assumptions calculator (budget, CPL, show-up, close) | Step 1 shipped in v1.6.0, automatic sync in v1.7.0. Decided 2026-12-29: the Ad account ID on the client's profile is the only link to a Meta account. Plan: `docs/PLAN_META_INTEGRATION.md`. Was F1 + F2 + F3. |
| 4 | Client offboarding | To define | - Offboarding process, then its screen | Logan asked 2026-11-24, together with publishing funnels in MS GHL sub-accounts. Process first. Was F10. |
| 5 | CP academy | Idea | - Department flow (mindmap style) so CPs understand paid media<br>- Academy page to study and ask Paid Ads questions | Was F6 + F7. |
| 6 | Report metrics by close model | Idea | - Reports show the metrics of each close model (e-commerce: purchases, ROAS, AOV; lead gen: leads, bookings, close rate) | Split from Requirements by close model on 2026-12-28. |

### Fix releases, in order
| Order | Release | Status | Items | Notes |
|---|---|---|---|---|
| 1 | Database cleanup | To define | - Drop columns the UI no longer uses: `clients.close_model` (and enum), `clients.crm`, `clients.next_step`, `clients.missing_from_client`, `clients.notes`, `clients.website_platform`<br>- Drop the legacy `user_role` values `account_manager` and `tech` (no profile can hold them since v1.1.0; the front no longer sends them)<br>- Drop the disabled attention columns once Needs attention is decided | Destructive: needs Jesiel's OK. Decided 2026-12-01: not now. Reviewed 2026-12-07, decided: later. Review: `client_overview` must be recreated without the columns and `import_clients` rewritten in the same migration (it still inserts them and would fail only at import time); `next_step`, `missing_from_client`, `website_platform` hold old text, Jesiel OK'd dropping it without backup; recommended not to drop the `user_role` values (recreating the enum touches 11 functions, 3 clients policies and a trigger, for no gain). Was C10. |
| 2 | Needs attention | To define | - Redesign the Needs attention logic | Turned off in migration 0013; the old rules are kept in `docs/DATA_MODEL.md`. Decided 2026-12-01: stays off for now. Was C9. |

### Shipped
| Version | Date | Track | What shipped (old codes) |
|---|---|---|---|
| v1.7.1 | 2026-12-29 | Fix | Meta access message: when an ad account cannot be read, the error asks to check the Ad account ID and that the client shared the account, no longer to assign it to the system user |
| v1.7.0 | 2026-12-29 | Feature | Automatic Meta sync: every hour the Hub reads every client that has an Ad account ID and shared the account with the Business Manager, with no assignment per account (migration 0032, pg_cron); the account list on the client page shows every shared account; "Sync all from Meta" also on the Overview |
| v1.6.0 | 2026-12-29 | Feature | Meta ads numbers in the Hub: reads daily campaign numbers from Meta (read only, Edge Function `meta-sync`, token in Supabase Vault); per client and day Meta is the default and the typed report is the fallback, never summed; Reports, Results and Overview show the source; the report form locks what Meta imported; "Sync all from Meta" in Reports; client page block to choose the ad account by name, sync it and pick the lead and purchase events; the Claude connector returns the same numbers (migrations 0029, 0030, 0031) |
| v1.5.4 | 2026-12-29 | Fix | All clients filters: Status filters by Active, Paused and Churned as the database defines them (by status or stage), plus statuses added in Settings; Stage puts paused clients in Paused, like Pipeline; the big numbers follow the search and filters |
| v1.5.3 | 2026-12-29 | Fix | App speed and client totals: the close model rule is read once instead of per row (migration 0028; client list about 90 ms to 8 ms, requirements 85 ms to 2 ms); one round trip less on Today, Requirements and search; no repeated refresh after creating a client; screens catch up after the realtime connection drops; client totals say what they count (active, paused, in pipeline) |
| v1.5.2 | 2026-12-28 | Fix | Requirement change safeguards: the "Applies to" editor names the clients (paused included) that have work on a requirement and would stop seeing it; changing a client's close model names the requirements with work it leaves behind; "Applies to" can be chosen when adding a requirement; Clients > Requirements says when an approval moves a client to the next stage |
| v1.5.1 | 2026-12-28 | Fix | Requirements screen by close model: Clients > Requirements shows one collapsible block per close model with only its own columns (no "N/A"); new Close model and Stage filters; Approved column and Show filter follow the chosen stage; requirement reads are paged (the API cut them at 1000 rows, also on Today and search) |
| v1.5.0 | 2026-12-28 | Feature | Requirements by close model: each stage requirement applies to all close models or only to chosen ones ("Applies to" in Settings, admins); checklists, stage progress, counts and auto-advance use only the requirements of the client's close model; a new close model can copy the requirements of another; close model required on new clients (Hub, CSV import and Claude connector) and never cleared; "Set close model" warning on clients without one (migration 0027). Decided: by close model, not by business type |
| v1.4.6 | 2026-12-14 | Fix | Today active clients only: Today leaves out paused and churned clients and drops the Paused stage card; the 7 delivery stage cards stay |
| v1.4.5 | 2026-12-14 | Fix | Ads launch wording: every launch date text says "ads" (Expected ads launch, Ads live since, ads launch chips, filter, bell, history, validation), database errors too (migration 0026), and the Claude connector descriptions; text only, no data change |
| v1.4.4 | 2026-12-08 | Fix | Requirements big numbers: Clients > Requirements shows total clients plus clients per delivery stage; big numbers and Show counts follow the Status, Client Partner and search filters |
| v1.4.3 | 2026-12-08 | Fix | Requirements status filter: Clients > Requirements has a Status filter (Active, Paused, or both) and opens on Active clients only |
| v1.4.2 | 2026-12-07 | Fix | Team & access speed: the Team & access screen reads every user's sign-in details in one paged call instead of one call per user; a failed read shows an error instead of marking everyone unavailable |
| v1.4.1 | 2026-12-07 | Fix | Database test baseline: DB tests reset the stage requirements to the 9 seeds inside their own rolled-back transaction, so requirements added in Settings no longer break them; all 12 DB test files pass |
| v1.4.0 | 2026-12-07 | Feature | Client results via Claude: connector tool get_client_results returns every Reports metric for one client and period, compared with the previous period by the Reports rule; data from the daily reports Media Buyers log; no reports = "no reports logged", never zero |
| v1.3.0 | 2026-12-07 | Feature | Client launch date: expected launch date per client (set by the CP on create, changed by media buyers and above), Launched on set automatically when the client leaves Go live (editable, may be a future scheduled start), status chips (Overdue, Launch, Launched, Scheduled, No launch date), Launch filter and sort on Today and Pipeline, overdue items in the bell for the client's Media Buyer, dates in the Claude connector (F13) |
| v1.2.1 | 2026-12-07 | Fix | Claude connector follow-ups: Activity tab shows "via Claude" on connector changes and names Client Partners and former users correctly; connector tool tests run with the other checks (`test:connector`). Decided: requirements stay with the Media Buyer for now |
| v1.2.0 | 2026-12-07 | Feature | Claude connector for CPs: remote MCP server (Supabase Edge Function `mcp`) with list_my_clients, get_client, list_options, create_client, update_client; sign-in through the Supabase OAuth 2.1 server and the new `/oauth/consent` page; every call runs as the user (RLS); connector writes tagged `source: claude_connector`; Client Partners can change Status of their own clients (F14) |
| v1.1.0 | 2026-12-07 | Feature | Roles and access: hierarchy admin > manager > media_buyer > client_partner > viewer; media buyers and Client Partners see only their own clients (RLS); Settings and Team & access admin only; Client Partner list entries link to user accounts (`link_client_partner`, unlinked automatically on role change); Client Partners create clients and edit details only; media buyers see their own row in By Media Buyer (F4, C7) |
| v1.0.017 | 2026-12-02 | Fix | App speed: guards check the session locally and reuse a cached check, 30s data cache, hover preload, optimistic saves, one write at a time, one refetch per burst of saves (C22) |
| v1.0.016 | 2026-12-01 | Fix | One layout standard on every screen (C1) |
| v1.0.015 | 2026-12-01 | Fix | Client page and New client redesign (C14) |
| v1.0.014 | 2026-12-01 | Fix | Today shows the client's company instead of the CP |
| v1.0.013 | 2026-12-01 | Fix | Ad tests use the shared client base: reusable tests, one client per run, results history (C17) |
| v1.0.012 | 2026-12-01 | Fix | Today screen and sidebar with submenus (C21); report form in US format with presets and live rates (C19, C20) |
| v1.0.011 | 2026-12-01 | Fix | Overview as a management dashboard (C11); overlapping reports no longer double count (C15) |
| v1.0.010 | 2026-12-01 | Fix | Stage requirements with auto-advance (C6); Pipeline shows completed steps (C16); new sidebar (F5) |
| v1.0.009 | 2026-11-30 | Fix | Website Platform removed (C12); header spacing in Clients and Reports (C8, C13); sidebar links to Operation and Team performance (C18) |
| v1.0.008 | 2026-11-30 | Fix | No free text in the client process; Needs attention turned off (C3) |
| v1.0.007 | 2026-11-30 | Fix | Close Model and CRM as option lists (C4, C5) |
| v1.0.002 to v1.0.004 | 2026-11-25 | Feature | Users edit their own profile (F8); deactivate a user and transfer their clients (F9) |
| v1.0.001 | 2026-11-25 | Fix | Opening a client no longer scrolls the list to the top (C2) |
