# Media Buying Hub

Internal platform of the Media Scaling Media Buying department: ad clients, assets, pipeline, results and reports. Owner: Jesiel Marins.

- Stack, branches, commits, versions and pre-push checks: `CONTRIBUTING.md`.
- Data model and business rules (views, stages, "needs attention"): `docs/DATA_MODEL.md`. Business rules live in the database, not in the UI.
- Production: https://media-buying-dep-media-scaling.vercel.app (Vercel, deploys on every push to `main`). Supabase `xbixyeviiivzfbtbswsk`.
- Login: Google, @mediascaling.com accounts only; first-time users are `viewer` (read-only).
- UI in English (leadership is American). No italics in text.
- **All system documentation must be in English** (this file, `docs/`, README, code comments, commit messages). Anything still in Portuguese gets translated the next time that file is touched, not in a separate pass.
- **Every commit gets a version** (`v1.0.000`, `v1.0.001`, …) at the start of its title (`v1.0.006 docs: ...`), in the footer `Version: vX.Y.ZZZ` and as an annotated git tag. Rules in `CONTRIBUTING.md`.
- Work **one phase at a time**. Commit, push, deploy and destructive database changes only with Jesiel's OK.

## Feature and fix backlog

Single source of what is left to do in the Hub. Every agent working here reads this section before starting and updates it when done: change the status and add the date and version. A new item takes the next number in its list (F for feature, C for fix), without renumbering the others.

Status: `Idea` (recorded, not defined) · `To define` (needs Jesiel's decision before coding) · `Planned` (defined, ready to pick up) · `In progress` · `Done` (date + version).

### Phase plan (agreed 2026-11-25)
1. C2, F8, F9: done.
2. Option menus: C4, C5, C3, then C6.
3. Structure and access: F4, F5.
4. Design review: C1.
5. Live data: F1 (blocked by the new Meta BM), F3 (can start on existing data), F2.
6. CP content and processes: F10, F6, F7.

### Fixes

| # | Item | Status | Notes |
|---|---|---|---|
| C1 | Design review of every screen (phase 4) | Planned | Visual reference in `C:\Projetos\Media Scaling\contexto\design-media-buying-hub.md`. |
| C2 | Clicking a client name in the Clients list scrolls the page to the top | Done 2026-11-25 (v1.0.001) | Opening/closing the inspector no longer resets scroll. |
| C3 | No free text in the client process: the flow is the fixed, linear stage sequence | Done 2026-11-30 (v1.0.008) | Decided 2026-11-30: Next step, Missing from client and Notes leave the UI (no per-stage options, no "waiting on client" flag). Columns stay in the database until C10. Needs attention turned off entirely (migration 0013) until C9. |
| C4 | Close Model as an option menu (like Niche) | Done 2026-11-30 (v1.0.007) | List: Application, Webinar, VSL, Challenge, Workshop, DM / Chat (replaces 1 Call / 2 Calls). Managed in Settings > Client lists. Migration 0012. Old `clients.close_model` column still to drop (destructive, needs OK). |
| C5 | CRM as an option menu (like Niche) | Done 2026-11-30 (v1.0.007) | List: GoHighLevel, HubSpot, Salesforce, Close. Managed in Settings > Client lists. Migration 0012. Old `clients.crm` column still to drop (destructive, needs OK). |
| C6 | Asset stages as an option menu (like Niche), and these stages define the process phases | To define | May lead to a full process review (7 stages, `client_overview` rules). Do after C3. |
| C7 | One Users screen for everyone in the system; whether a user is a CP or anything else comes from the role or title assigned to them | To define | Added 2026-11-30. The type is `profiles.role` (decided 2026-11-30), not the job title. Ties in with F4. |
| C8 | Clients tab: column header spacing is too tight | Planned | Added 2026-11-30. Can go in with C1. |
| C9 | Redesign the Needs attention logic | To define | Added 2026-11-30. Turned off in 0013; the previous rules are kept in `docs/DATA_MODEL.md` as a starting point. |
| C10 | Database cleanup sprint | To define | Added 2026-11-30. Drop the columns the UI no longer uses: `clients.close_model` (and enum), `clients.crm`, `clients.next_step`, `clients.missing_from_client`, `clients.notes`, and the disabled attention columns once C9 is decided. Destructive: needs Jesiel's OK. |

### Features

| # | Item | Status | Notes |
|---|---|---|---|
| F1 | Automatic Meta connection (live campaign data) | Idea | Depends on the new Meta BM and on client accounts being in it. Base for F2 and F3. |
| F2 | CPs see funnel data (GHL + Meta) in real time | Idea | Jesiel promised leadership to open the Hub to the whole company, mainly CPs. Depends on F1, a GHL integration and F4. |
| F3 | Results forecasting + assumptions calculator | Idea | Funnel forecast from budget and rates (CPL, show-up, close). |
| F4 | User hierarchy | Planned | Roles decided 2026-11-30, and no others: `admin` (full access; Logan, Vince), `manager` (every management position in the company; Kam, who manages the CPs), `media_buyer` (manages only their own clients and sees no other clients' data), `client_partner` (CPs who are not managers), `viewer` (new user with nothing assigned yet; transitional). Today's roles are admin, manager, account_manager, tech, viewer: `account_manager` becomes `media_buyer` and `tech` goes away, so existing users need a migration. Media buyer isolation needs RLS changes. Per-role access is set in F11. |
| F5 | Reorganize the sidebar (platform sections) | To define | Menus approved 2026-11-23: Overview, Pipeline, My queue, Clients, Assets, Ad ideas, Reports, Settings. |
| F6 | Section with the department flow (mindmap style) so CPs understand how paid media works | Idea | |
| F7 | Academy page for CPs to study and ask Paid Ads questions | Idea | May contain F6. |
| F8 | Users edit their own profile | Done 2026-11-25 (v1.0.002, v1.0.003) | Account page: picture (`avatars` bucket), name, job title, phone. Migration 0011. |
| F9 | Deactivate a user and transfer their clients | Done 2026-11-25 (v1.0.002, v1.0.004) | Team: "Transfer clients" without deactivating, per-client split on offboarding; viewers/tech can no longer receive a portfolio. Migration 0011. |
| F10 | Design the client offboarding process | To define | Logan asked (2026-11-24) together with publishing funnels in MS GHL sub-accounts. Process first, then screen. |
| F11 | Settings menu to set what each user type can access | To define | Added 2026-11-30. Screen for the rules defined in F4; do after F4. |
