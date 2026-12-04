# Plan: expected launch date (F13) and Claude connector (F14)

Status: Planned (2026-12-02). Planning only, nothing implemented. Owner: Jesiel.
Origin: CP x Ads sync with Kam and Vince (2026-12-02). Kam asked to see which clients are ready for ads and to stop entering new clients by hand.

## F13. Expected launch date

### Goal
Each ads client gets the date the ads are expected to go live. The Hub shows who launches first and flags clients that missed their date.

### Decisions (Jesiel, 2026-12-02)
| Topic | Decision |
|---|---|
| What "ready" means | The client is ready, and live, when the Go live stage is complete (all its requirements Approved: Publish funnel, Install pixel and verify events, Run end-to-end test, Launch ads, Confirm delivery after 72h, Notify CP of launch). No separate readiness field. |
| What is compared | `expected_launch_date` against the day the client leaves Go live. |
| Stages | The client keeps moving through the stages as usual. The date does not hold or move anyone. |
| No date | A client who does not want ads yet (e.g. Ravit) has no date: shown as "No launch date", last in the priority order. |
| Free text | None. Readiness comes from stage requirements, as today. |
| Who sets the date | The CP sets it when creating the client (Claude connector or New client form). After that, only `media_buyer` (and `admin`) can change it. |
| Alerts | The Hub only warns. On the expected date, if Go live is not complete, the client turns Overdue. |

### Data model (one migration)
1. `clients.expected_launch_date date`, nullable.
2. `clients.launched_at timestamptz`, nullable: set by trigger the first time the client moves from Go live to Optimize. Never cleared by a later demotion.
3. `client_overview` gets, appended at the end: `expected_launch_date`, `launched_at`, `launch_status` (`launched`, `on_track`, `overdue`, `no_date`), `days_overdue`.
   - `launched`: `launched_at` is set.
   - `overdue`: not launched and `private.business_today() > expected_launch_date`.
   - `on_track`: not launched, date today or later.
   - `no_date`: not launched, no date.
4. Write rule in the database: after insert, only `media_buyer` and `admin` can update `expected_launch_date` (trigger check). Every change writes an event with old and new date.
5. Computed on read, so no scheduler is needed.

### Screens
1. New client form: "Expected launch date" under the required fields (optional).
2. Client page header: launch date and status chip (On track, Overdue by N days, Launched on date, No launch date). Editable only by media buyers and admins.
3. Today and Pipeline: sort by expected launch date, no-date last; filter "Launch: Overdue, This week, This month, No date"; Overdue badge on the card.
4. Bell: one item per overdue client for its media buyer.

### Tests
Status for each case (launched, on track, overdue, no date); `launched_at` set once and kept after a demotion; CP can set the date on create but not change it; media buyer can change it; event written on change.

## F14. Claude connector (MCP)

### Goal
A CP asks their own Claude ("create the client from today's Welcome Call, CP Maya, launch January 5") and the Hub is updated, with no manual entry. "Cloud" in the sync meant Claude.

### Decisions (Jesiel, 2026-12-02)
| Topic | Decision |
|---|---|
| Who uses it | Every CP, through Claude Team (custom connectors allowed). |
| Identity | Each CP signs in with their own Hub user and role. Every call runs as that user. |
| Scope | A CP sees and edits only their own clients. |
| Tools in v1 | Create client; list and view status of own clients; view results; edit client data. |
| Rollout | Run in parallel with the Slack #welcome-calls channel at first and cross-check (Vince), then rely on the connector. |

### Design
- Remote MCP server served by the Hub on Vercel (Streamable HTTP), added once as a custom connector by the Claude Team admin.
- Sign-in by OAuth with the Hub's Supabase Auth (Google, @mediascaling.com only). Calls use the user's session, so RLS decides what each CP can read or write. No service key in the connector.
- Tools:
  - `create_client`: name, company, offer, client partner (defaults to the caller), optional niche, monthly budget, expected launch date. Same validation as the New client form. Starts in Onboarding.
  - `list_my_clients`: own clients with stage, launch status and open requirements count.
  - `get_client_status`: stage, requirements of the current stage with status, expected launch date, launch status, last update.
  - `get_client_results`: spend, leads, booked calls, sales, revenue and the Reports rates for a period. Same formulas as Reports (one definition in the database).
  - `update_client`: client detail fields only. Cannot change stage, requirement statuses, client partner or the expected launch date (F13 rule).
- Every write records an event with `source = 'claude_connector'` and the user.
- Clear errors back to Claude (missing field, not your client, not allowed for your role), so the CP's Claude can fix and retry.

### Open points (not blocking the plan)
- Who adds the connector in the Claude Team admin settings: Logan or Matt.
- The client brain (Amanda's repo) already runs in the CPs' Claude; the connector works alongside it.

### Tests
CP creates a client and sees it; CP cannot read another CP's client; CP cannot change stage, requirements or launch date; results match Reports for the same period; event written with the connector source; invalid input returns a readable error.

## Dependencies and backlog overlap
| Item | Relation |
|---|---|
| F4 (roles) | Required first for both: `client_partner` and `media_buyer` roles, and RLS so each CP and media buyer sees only their own clients. |
| C7 (one Users screen; CP is a user) | Required for F14: a client's CP must be a Hub user, not a name in the `client_partners` list. |
| F11 (access per role) | Later screen for what each role can do; F13 and F14 rules live in the database until then. |
| F2 (CPs see funnel data) | `get_client_results` covers part of it inside Claude. |
| C10 (cleanup) | `clients.notes` stays unused; F13 adds no free text. |
| F12 (KPI stages) | Independent. `launched_at` marks the move Go live to Optimize that F12 starts from. |
| Recommended ad budget | Out of the Hub (decided 2026-12-02): agreed manually with the CPs. |

Order: F4 and C7 before F13 and F14. Priority against F12 to be decided by Jesiel (CP-facing items get higher priority).
