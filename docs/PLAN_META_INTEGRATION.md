# Plan: Meta integration (campaign data in the Hub)

Status: In progress (2026-12-29). Owner: Jesiel.

Resumed on 2026-12-29: a client shared an ad account. Before that no client had, and the plan was
on hold.

## Decided

- Use Media Scaling's own Business Manager with a system user token, not a login per client
  (2026-11-23).
- The clients Business Manager exists since 2026-11-28, with full access for Logan and linked to
  Leadsie, which clients use to share their assets.
- Meta data must be daily, in the shape of `performance_reports`, so the KPI rule
  (`docs/PLAN_KPI_STAGE_RULES.md`) works unchanged.
- GHL data and the results forecast come later; both depend on this.
- Manual entry stays, as the fallback for days Meta did not import (2026-12-29). The rule, built in
  a later step and in the database:
  - Per client and day: if Meta imported the day, Meta is used; otherwise the typed report is used.
    The two are never summed.
  - Days Meta imported are locked in the entry form. If Meta later imports a day that was typed,
    Meta is used and the typed row is kept.
  - Booked calls and sales closed outside the site are always typed until the GHL integration.
  - Every number shows its source.

## What Meta gives

- Per day and campaign: spend, impressions, clicks, page views, leads, and purchases and revenue
  when the pixel sends them.
- Not booked calls or sales closed outside the site: manual until the GHL integration.
- Meta refreshes insights every 15 minutes and can change a day for up to 28 days, so each sync
  re-reads the last 28 days.

## Steps

1. **Meta setup (Jesiel).** App inside the clients Business Manager with `ads_read` only, business
   verification, system user with access to the ad accounts, token stored in Supabase Vault
   (never in chat or in the repo), Ad account ID filled in on each client.
2. **Prove it with one account.** Compare the numbers with Ads Manager.
3. **Sync and show (feature release).**
   - Database: a new table with Meta numbers per client, day and campaign, separate from the manual
     reports. Typed numbers are never overwritten. Built in step 1 below.
   - The rule per client and day (see Decided), in the database.
   - A Supabase function syncs and logs errors per client. Built in step 1 below, scheduled in
     step 3.
   - The entry form locks the days Meta imported.
   - Reports, Results and Overview show the source and the last update; the client page shows
     whether the account is connected. The Claude connector returns the same numbers.

## Step 1: read and store (applied and deployed 2026-12-29)

Nothing on screen changes. The manual reports and the performance functions are untouched.

- Migration `0029`: `meta_connections`, `meta_daily_insights`, `meta_imported_days` and
  `replace_meta_insights`. Rules in `docs/DATA_MODEL.md` section 20.
- A day with no ads has no row from Meta but was still imported, so `meta_imported_days` records
  every day of each complete read. A failed or partial read records nothing. The current day is
  recorded as not closed.
- Edge Function `meta-sync` (`supabase/functions/meta-sync/`): reads every non-churned client with
  an Ad account ID. 90 days the first time, then 28 days plus any days missed since the last success
  (90 at most).
- `npm run meta:check`: prints one account's last 30 days, to compare with Ads Manager and to choose
  the lead and purchase events. Writes nothing.
- Tests: `npm run test:meta` (no network) and `supabase/tests/meta_insights.sql` (rolled back).

To go live, in this order: put `META_ACCESS_TOKEN` in `.env` and run `npm run meta:check`; apply
`0029` and `0030`; run `npm run meta:store-token`; deploy `meta-sync`; run
it once and compare the stored numbers with Ads Manager.

To confirm with the first real account:

- Version `v27.0`: Meta's Insights page uses it in its examples, but its version list did not show it
  on 2026-12-29.
- Meta leaves archived and deleted campaigns out by default, which would erase their past spend from
  the Hub, so the request asks for every campaign status. Check that an archived campaign appears.

## Step 2: use the numbers (shipped 2026-12-29, v1.6.0)

- Migration `0031`: the rule per client and day, `performance_day_sources`, `client_meta_status` and
  `set_meta_events`. Rules in `docs/DATA_MODEL.md` section 20.
- `meta-sync` syncs every client at once (4 accounts at a time) or one client, lists the accounts the
  token can read and accepts calls from the Hub's own origin.
- The Claude connector says when a number comes from Meta and treats a day imported from Meta as data.
- Tests: `supabase/tests/meta_results.sql` (rolled back) and `npm run test:meta`.

## Step 3: automatic sync (shipped 2026-12-29, v1.7.0)

- Migration `0032`: every hour the database calls `meta-sync`, which reads every client that is not
  churned and has an Ad account ID.
- The token belongs to an admin system user of the clients Business Manager. It reads the accounts
  clients shared without being assigned to each one, so a new client needs only two things: the
  account shared with the Business Manager and its ID on the client's profile.
- Decided 2026-12-29: the Ad account ID on the profile is the only link between a client and an
  account. Names are not compared.
- The Hub only sends GET requests to Meta. If the token leaks, revoke it in the Business Manager and
  store a new one with `npm run meta:store-token`.

## Meta access rules (read 2026-12-28, check again before starting)

Source: https://developers.facebook.com/docs/marketing-api/get-started/authorization/

- Limited access is for development only. Reading other people's ad accounts in production needs
  advanced access to `ads_read` through App Review.
- Full access asks for 500 successful calls in 15 days with an error rate under 15%.
- The app and the system user must belong to the same Business Manager. Tokens can last 60 days
  (recommended by Meta, must be refreshed) or not expire.

## Risks

- App Review time depends on Meta.
- Meta closes the day in the ad account's time zone, which can differ from the Hub's business day.
- "Lead" can be a different event in each account: each client needs its lead event defined.

## Open decisions

1. Is the Business Manager verified, and does it have an app?
2. Which account to test with?

Decided 2026-12-29: the current day counts as imported once it was read. Only the client's current ad
account counts.

## Proven with one account (2026-12-29)

Three months of one client's account (67 campaign days): spend, impressions and link clicks were the same as
Meta's account total. The app still has limited access and could read a client's account; App Review is
still needed for production use. That account has no lead or purchase events yet.

This repository is public: never write client names, account ids or client numbers here.
