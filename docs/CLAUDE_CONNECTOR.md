# Claude connector (MCP server)

Lets each Client Partner (CP) create clients and update a client's Details from their own Claude
(Claude Team custom connector). Every call runs as that person's Hub user, so the Hub's roles and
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
| `list_options` | none | `you`, offers, niches, close_models, crms, statuses, onboarding_forms; plus `client_partners` for Media Buyers and above |
| `create_client` | required `name`, `company`, `offer`; `client_partner` (required for Media Buyers and above, never for a CP); optional `niche`, `ticket`, `close_model`, `crm`, `monthly_ad_budget`, `ad_account_id`, `onboarding_form`, `links`, `expected_launch_date` | the new client, as `get_client` |
| `update_client` | `client_id`, `fields` with any of: name, company, offer, niche, ticket, close_model, crm, monthly_ad_budget, ad_account_id, onboarding_form, status, links, expected_launch_date, launched_on | the updated client, as `get_client` |

Rules:

- Lists take names (case-insensitive), resolved to ids: niche, close model, CRM, status (active
  entries only). Amounts accept `5000` or `"$5,000.00"`. `null` clears an optional field; Name,
  Company, Offer and Status cannot be cleared.
- `create_client` follows the web New client form: Name, Company and Offer required, duplicate
  name + company refused, stage Onboarding with the default status. A Client Partner is always the
  new client's Client Partner and sets no Media Buyer. A Media Buyer runs the clients they create;
  admins and managers set the Media Buyer later in the Hub.
- `update_client` refuses Stage, Media Buyer, Client Partner and unknown fields. A CP can change
  only their own clients (RLS); since `0023` that includes Status.
- Viewers can read but not write.
- Launch dates (since release "Client launch date", migration `0024`, `docs/DATA_MODEL.md`
  section 18): dates are `YYYY-MM-DD` (an impossible or free-text date returns `Expected launch
  date must be a real date like 2027-01-05 (YYYY-MM-DD), got '...'.`). A Client Partner sets
  `expected_launch_date` only in `create_client`; changing it later, or setting `launched_on`,
  returns `Not allowed for your role: Only Media Buyers and above can change the expected launch
  date.` / `... can set the launch date.` (decided by the database, not the function).
  `launched_on` may be in the future (ads scheduled to start later) and then still counts as
  `launched`; both dates must be between 2020-01-01 and 2099-12-31. `launch_status` is `launched`, `overdue`, `on_track` or
  `no_date`; `days_overdue` is `0` unless overdue.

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
