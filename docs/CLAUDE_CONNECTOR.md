# Claude connector (MCP server)

Lets each Client Partner (CP) create clients, update a client's Details and read a client's
results from their own Claude (Claude Team custom connector). Every call runs as that person's Hub user, so the Hub's roles and
access rules (`docs/DATA_MODEL.md`, section 16) decide what they can see and change.

## Endpoint

`https://xbixyeviiivzfbtbswsk.supabase.co/functions/v1/mcp`

- Supabase Edge Function `mcp` (`supabase/functions/mcp/`), Streamable HTTP transport.
- `verify_jwt = false` (`supabase/config.toml`): the function verifies tokens itself.
- Protected resource metadata (RFC 9728):
  `https://xbixyeviiivzfbtbswsk.supabase.co/functions/v1/mcp/oauth-protected-resource`.
  Authorization server: `https://xbixyeviiivzfbtbswsk.supabase.co/auth/v1`.
- A request without a valid user token gets `401` with
  `WWW-Authenticate: Bearer resource_metadata="<metadata URL>"`.

Deploy (with the Supabase CLI): `supabase functions deploy mcp --project-ref xbixyeviiivzfbtbswsk`.

## How sign-in works

1. Claude calls the endpoint, gets the `401` and reads the metadata, which points to Supabase
   Auth as the OAuth 2.1 server.
2. Claude registers itself (Dynamic Client Registration) and starts the authorization code flow
   with PKCE (S256). Redirect: `https://claude.ai/api/mcp/auth_callback`.
3. Supabase Auth sends the person to the Hub consent page `/oauth/consent?authorization_id=...`.
   The page signs them in with Google (@mediascaling.com) if needed and shows Approve / Deny.
4. Claude receives an access token (a normal Supabase user JWT, ES256, with an extra `client_id`
   claim) and a refresh token. Every tool call sends it; the function verifies it against the
   project JWKS and runs all queries as that user. No secret key is used.

Writes made through the connector are tagged in the client's activity: the event payload has
`source: "claude_connector"` and `oauth_client_id` (migration `0023`).

## Tools

All tools return JSON text. Errors come back as readable text (`isError`), so Claude can fix the
input and retry, for example `Niche 'X' not found. Options: ...`, `Client not found or not
yours.`, `Not allowed for your role: Stage. ...`, `A client with this name and company already
exists.`

| Tool | Input | Output |
| --- | --- | --- |
| `list_my_clients` | `search?` (name or company, case-insensitive) | `you` (name, role), `count`, `clients[]`: id, name, company, status, stage, client_partner, media_buyer, last_update, expected_launch_date, launched_on, launch_status, days_overdue |
| `get_client` | `client_id` or `name` (name or company; several matches return the ids to choose from) | id, name, company, offer, niche, ticket, close_model, crm, monthly_ad_budget, ad_account_id, onboarding_form, status, stage, client_partner, media_buyer, links, last_update, expected_launch_date, launched_on, launch_status, days_overdue, created_at, hub_url |
| `get_client_results` | `client_id` or `name` (as `get_client`); required `from`, `to` (YYYY-MM-DD, inclusive, at most 731 days) | `client` (id, name, company), `period` and `previous_period` (from, to, days), `reports_count` (typed reports) and `days_with_data` (typed or imported from Meta) (current, previous), `metrics`: for each of spend, impressions, clicks, page_views, leads, booked_calls, sales, revenue, ctr, cpc, cpl, cost_per_booking, connect_rate, opt_in_rate, booking_rate, close_rate, cost_per_sale, roas: `current`, `previous`, `change_pct`; `units`, `source`, `note` (no data or partial coverage, else null) |
| `list_options` | none | `you`, offers, niches, close_models, crms, statuses, onboarding_forms; plus `client_partners` for Media Buyers and above |
| `create_client` | required `name`, `company`, `offer`, `close_model` (every role; it decides the client's checklist); `client_partner` (required for Media Buyers and above, never for a CP); optional `niche`, `ticket`, `crm`, `monthly_ad_budget`, `ad_account_id`, `onboarding_form`, `links`, `expected_launch_date` | the new client, as `get_client` |
| `update_client` | `client_id`, `fields` with any of: name, company, offer, niche, ticket, close_model, crm, monthly_ad_budget, ad_account_id, onboarding_form, status, links, expected_launch_date, launched_on | the updated client, as `get_client` |

Rules:

- Lists take names (case-insensitive), resolved to ids: niche, close model, CRM, status (active
  entries only). Amounts accept `5000` or `"$5,000.00"`. `null` clears an optional field; Name,
  Company, Offer, Status and Close model cannot be cleared (`The close model can't be cleared.`).
- `create_client` follows the web New client form: Name, Company, Offer and Close model required
  (since release v1.5.0, migration `0027`: the close model decides which stage requirements apply
  to the client; missing returns `Fill in Close model. Choose a close model. It decides the
  client's checklist.`), duplicate
  name + company refused, stage Onboarding with the default status. A Client Partner is always the
  new client's Client Partner and sets no Media Buyer. A Media Buyer runs the clients they create;
  admins and managers set the Media Buyer later in the Hub.
- `update_client` refuses Stage, Media Buyer, Client Partner and unknown fields. A CP can change
  only their own clients (RLS); since `0023` that includes Status.
- Viewers can read but not write.
- `get_client_results` (release "Client results via Claude"): the numbers of the Reports screen
  for one client. Since `0031` each day uses Meta's numbers when Meta imported it, otherwise the
  report the Media Buyer logged (`docs/DATA_MODEL.md` section 20). It calls `public.performance_by_client` as the caller with
  `p_client_ids = [client]` and the comparison range, so RLS scopes the client and the overlap
  rule applies (`docs/DATA_MODEL.md` sections 3, 10, 14.2); no formula is computed in the
  function. `from` and `to` are required and the tool description tells Claude to ask the user
  for the period instead of picking one. The previous period follows the Reports "Previous
  period" option (`previousPeriod` in `tools.ts` mirrors `comparisonRange(..., "previous_period")`
  in `src/lib/compare-periods.ts`, and a test checks both agree): a full calendar month compares
  with the full month before (Nov 1-30 vs Oct 1-31, Feb 1-28 vs Jan 1-31); a range that starts on
  the 1st and ends in the same month (month-to-date shape, decided by the dates, not by today)
  compares with the same days of the previous month, clamped to its end (Dec 1-7 vs Nov 1-7, Mar
  1-30 vs Feb 1-28); any other range compares with the same number of days right before it (Dec
  3-9 vs Nov 26-Dec 2). The two periods can differ in length (`days` is given for each); the
  partial note compares each period with its own length. `change_pct` = (current -
  previous) / |previous| x 100, 1 decimal, null when either side is null or previous is 0 (same
  as `metricChange` in `src/lib/compare-periods.ts`). No data is not zero: a period without
  data returns null metrics and `note` says `No data for <client> between <from> and <to>.`; a
  period with days without data says `Partial: data covers N of M days ...`.
  Rates with a zero denominator are null (database rule). Another CP's client returns `Client not
  found or not yours.`; bad dates return readable errors (`from is required (YYYY-MM-DD). Ask the
  user which period ...`, `... must be a real date like 2027-01-05 ...`, `The period ends before
  it starts ...`, `The period is N days long; the maximum is 731.`).
- Ads launch dates (since release "Client launch date", migration `0024`, `docs/DATA_MODEL.md`
  section 18): both dates are about the client's ads going live. `expected_launch_date` is the
  Expected ads launch (the day the ads should go live); `launched_on` is Ads live since (the day
  the ads went live or are scheduled to start). Dates are `YYYY-MM-DD`; an impossible or
  free-text date returns `Expected ads launch must be a real date like 2027-01-05 (YYYY-MM-DD),
  got '...'.` (or `Ads live since must be ...`). A Client Partner sets `expected_launch_date`
  only in `create_client`; changing it later, or setting `launched_on`, returns `Not allowed for
  your role: Only Media Buyers and above can change the expected ads launch.` / `... can set
  the ads live date.` (decided by the database, migration `0026`).
  `launched_on` may be in the future (ads scheduled to start later) and then still counts as
  `launched`; both dates must be between 2020-01-01 and 2099-12-31. `launch_status` is the ads
  launch status: `launched` (ads live), `overdue` (ads launch overdue), `on_track` or `no_date`
  (no ads launch date); `days_overdue` is `0` unless the ads launch is overdue.

## Setup

### Supabase dashboard (Jesiel, once)

1. Authentication > URL Configuration: Site URL = `https://media-buying-dep-media-scaling.vercel.app`
   (the consent page is built from it).
2. Authentication > OAuth Server: enable the OAuth 2.1 server; Authorization path
   `/oauth/consent`; turn on Allow Dynamic Client Registration.
3. Keep the asymmetric JWT signing key (ES256) as the current key; the function rejects legacy
   HS256 tokens.

### Claude organization (Logan, Owner, once)

Organization settings > Connectors > Add > Custom > Web. Name: Media Buying Hub. URL: the
endpoint above. Sign-in: OAuth with automatic registration (DCR); no client id or secret.

### Each CP (once)

1. Sign in to the Hub once with Google, so a Hub user exists, and ask a Hub admin for the Client
   Partner role (new users start as Viewer).
2. In Claude: Customize > Connectors > Media Buying Hub > Connect. Approve on the Hub consent page.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Connect fails before the consent page | OAuth Server or DCR off in Supabase, or Site URL wrong. Check the dashboard settings above. |
| Consent page shows an error | The Hub page `/oauth/consent` failed: check the authorization id in the URL and that the person signs in with an @mediascaling.com account. |
| "Your Hub user was not found" / "deactivated" | Sign in to the Hub once; an admin restores deactivated users in Team & access. |
| "Not allowed for your role: Viewers can only read" | The user is still Viewer. An admin sets the role in Team & access. |
| `list_my_clients` is empty for a CP | The CP is not yet the Client Partner user of any client (`clients.client_partner_user_id`). A Hub admin links their Client Partner list entry to their user (`link_client_partner`). |
| Every call returns 401 | Token expired and refresh failed, or the connector was revoked. Disconnect and connect again. |
| Tool error "Unexpected error" | Check the function logs (Supabase > Edge Functions > mcp > Logs). |

## Tests

- `supabase/tests/claude_connector.sql`: database rules under connector claims (rolled back).
- `supabase/tests/launch_date.sql`: launch date rules, including a change made under connector
  claims (rolled back).
- `npm run test:connector` (`node --experimental-strip-types supabase/functions/mcp/tools.test.ts`): the tool handlers
  against the real database as throwaway users, in a transaction that rolls back (needs
  `DATABASE_URL` in `.env`).
