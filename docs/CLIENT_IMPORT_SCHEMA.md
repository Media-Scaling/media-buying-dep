# Client CSV import schema

This contract reflects `drizzle/migrations/0000_baseline.sql`,
`drizzle/migrations/0001_client_partner_text.sql` and
`drizzle/migrations/0007_client_partner_niche_lists.sql`. The importer writes only to
`public.clients`; a database trigger creates the 9 asset rows (`client_assets`) for each
client it inserts.

## CSV columns

| CSV column            | Database destination           | Required | Blank/default         |
| --------------------- | ------------------------------ | -------- | --------------------- |
| `name`                | `clients.name` (client person) | Yes      | —                     |
| `business`            | `clients.business`             | No       | `null`                |
| `client_partner`      | `clients.client_partner_id`    | No       | `null`; from the list |
| `owner_email`         | resolved to `assigned_am_id`   | No       | default owner or none |
| `offer`               | `clients.offer`                | No       | `null`                |
| `niche`               | `clients.niche_id`             | No       | `null`; from the list |
| `status`              | `clients.status`               | No       | `Onboarding`          |
| `onboarding_form`     | `clients.onboarding_form`      | No       | `null`                |
| `ticket`              | `clients.ticket`               | No       | `null`; e.g. `5000`   |
| `close_model`         | `clients.close_model`          | No       | `null`                |
| `monthly_ad_budget`   | `clients.monthly_ad_budget`    | No       | `null`; e.g. `$3,000` |
| `crm`                 | `clients.crm`                  | No       | `null`                |
| `website_platform`    | `clients.website_platform`     | No       | `null`                |
| `ad_account_id`       | `clients.ad_account_id`        | No       | `null`                |
| `phase`               | `clients.phase`                | No       | `Onboarding`          |
| `missing_from_client` | `clients.missing_from_client`  | No       | `null`                |
| `next_step`           | `clients.next_step`            | No       | `null`                |
| `links`               | `clients.links`                | No       | `null`                |
| `notes`               | `clients.notes`                | No       | `null`                |

Accepted values (matched case-insensitively, stored in canonical form):

- `offer`: `OSS`, `VSS`, `ISS`;
- `client_partner`: a name in the Client Partner list (Settings), active entries only;
- `niche`: a name in the niche list (Settings), active entries only. The list starts with
  `Finance`, `Health`, `Education`, `Car Dealer`, `Apparel`, `Other`;
- `status`: `Active`, `Onboarding`, `Paused`, `Churn`;
- `onboarding_form`: `Filled`, `Sent`, `Missing Info`;
- `close_model`: `1 Call`, `2 Calls`;
- `phase`: `Onboarding`, `Build`, `Approval`, `Editing`, `Go live`, `Optimize`, `Scale`, `Paused`.

## Identity and authorization

- A client is identified by `name` + `business`, ignoring case and outer spaces (unique index
  `clients_identity_unique`). Repeats inside the file are rejected; clients already visible
  to the user are marked as existing and skipped.
- `client_partner` and `niche` are matched by name (case-insensitive, extra spaces ignored)
  against the admin-managed lists `client_partners` and `niches` and sent as
  `client_partner_id` / `niche_id`. An unknown or archived name rejects the row with the
  list of valid options; the import never creates list entries. CPs are not app users, so a
  CP is never resolved to a profile.
- `owner_email` sets the internal owner (`assigned_am_id`), the app user whose portfolio
  holds the client for access control. It is not the Client Partner.
- A non-manager (role `account_manager`) imports only into their own portfolio: the owner is
  always themselves. A manager can set `owner_email` per row, pick an optional default owner,
  or leave the client without an owner (managers still see it).
- `public.import_clients(jsonb)` repeats authorization and validation, runs in one
  transaction and returns `created` or `skipped_duplicate` per row, including duplicates the
  user cannot see.

## File rules

- UTF-8 CSV with comma delimiter; quoted commas, escaped quotes and line breaks are supported.
- Header order is flexible; only `name` is required.
- Unknown and duplicate headers are rejected so misspelled columns cannot be ignored.
- Maximum batch size: 500 clients.
