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

Current release: none. Last shipped: v1.3.0 (2026-12-07, Client launch date). Next: **Client results via Claude**.

### Feature releases, in order
| Order | Release | Status | Items | Notes |
|---|---|---|---|---|
| 1 | Client results via Claude | Planned | - Claude connector tool for a client's results in a period: spend, leads, booked calls, sales, revenue and the Reports rates, with the same formulas as Reports | Added 2026-12-07 (Jesiel). Each CP sees only their own clients (RLS). Position set by Claude; Jesiel may reorder. |
| 2 | Role permissions screen | To define | - Settings screen to set what each role can access | Split from Roles and access on 2026-12-04. Until then the rules live in the database. Was F11. |
| 3 | KPI-driven Optimize and Scale | Planned | - Per-client KPI target<br>- Metric catalog and windows editable in Settings<br>- 7-day aggregate from daily reports<br>- Automatic move Optimize to Scale and back, on report save | Added 2026-12-02. Plan and decisions in `docs/PLAN_KPI_STAGE_RULES.md`. No scheduler yet. Was F12. |
| 4 | Live funnel data | Idea | - Automatic Meta connection (live campaign data)<br>- CPs see funnel data (GHL + Meta) in real time<br>- Results forecast and assumptions calculator (budget, CPL, show-up, close) | Depends on the new Meta BM with client accounts in it, a GHL integration and Roles and access. Jesiel promised leadership to open the Hub to the whole company, mainly CPs. Was F1 + F2 + F3. |
| 5 | Client offboarding | To define | - Offboarding process, then its screen | Logan asked 2026-11-24, together with publishing funnels in MS GHL sub-accounts. Process first. Was F10. |
| 6 | CP academy | Idea | - Department flow (mindmap style) so CPs understand paid media<br>- Academy page to study and ask Paid Ads questions | Was F6 + F7. |

### Fix releases, in order
| Order | Release | Status | Items | Notes |
|---|---|---|---|---|
| 1 | Database cleanup | To define | - Drop columns the UI no longer uses: `clients.close_model` (and enum), `clients.crm`, `clients.next_step`, `clients.missing_from_client`, `clients.notes`, `clients.website_platform`<br>- Drop the legacy `user_role` values `account_manager` and `tech` (no profile can hold them since v1.1.0; the front no longer sends them)<br>- Drop the disabled attention columns once Needs attention is decided | Destructive: needs Jesiel's OK. Decided 2026-12-01: not now. Was C10. |
| 2 | Team & access speed | Idea | - The Team screen's server function reads each user's login one by one (`src/lib/team.functions.ts`): read them in one call | Found in the 2026-12-02 performance audit. Only admins use the screen. |
| 3 | Needs attention | To define | - Redesign the Needs attention logic | Turned off in migration 0013; the old rules are kept in `docs/DATA_MODEL.md`. Decided 2026-12-01: stays off for now. Was C9. |
| 4 | Database test baseline | Planned | - Make the 19 failing DB tests in `client_overview_rules`, `e2e_asset_status_propagation` and `stage_requirements` independent of the live stage requirements (they expect the 9 seeded ones; production has 22) | Added 2026-12-07. Not related to Database cleanup (no schema change, tests only). Failing since before v1.1.0. |

### Shipped
| Version | Date | Track | What shipped (old codes) |
|---|---|---|---|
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
