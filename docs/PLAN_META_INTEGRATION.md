# Plan: Meta integration (campaign data in the Hub)

Status: On hold (2026-12-28). Owner: Jesiel. Planning only, nothing implemented.

**Resume when** the first client shares an ad account and its assets (pixel, page) with the Media
Scaling clients Business Manager. On 2026-12-28 no client had done it. One client has an Ad account
ID in the Hub, but the account is not shared yet.

## Decided

- Use Media Scaling's own Business Manager with a system user token, not a login per client
  (2026-11-23).
- The clients Business Manager exists since 2026-11-28, with full access for Logan and linked to
  Leadsie, which clients use to share their assets.
- Meta data must be daily, in the shape of `performance_reports`, so the KPI rule
  (`docs/PLAN_KPI_STAGE_RULES.md`) works unchanged.
- GHL data and the results forecast come later; both depend on this.

## What Meta gives

- Per day and campaign: spend, impressions, clicks, page views, leads, and purchases and revenue
  when the pixel sends them.
- Not booked calls or sales closed outside the site: manual until the GHL integration.
- Meta refreshes insights every 15 minutes and can change a day for up to 28 days, so each sync
  re-reads the last 28 days.

## Steps

1. **Meta setup (Jesiel).** App inside the clients Business Manager with `ads_read` only, business
   verification, system user with access to the ad accounts, token stored as a Supabase secret
   (never in chat or in the repo), Ad account ID filled in on each client.
2. **Prove it with one account.** Compare the numbers with Ads Manager.
3. **Sync and show (feature release).**
   - Database: a new table with Meta numbers per client, day and campaign, separate from the manual
     reports. Typed numbers are never overwritten.
   - One rule, in the database: which source wins per field.
   - A scheduled Supabase function syncs and logs errors per client.
   - Reports, Results and Overview show the source and the last update; the client page shows
     whether the account is connected. The Claude connector returns the same numbers.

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
2. Sync every hour, with a "Sync now" button? Recommended: yes.
3. In the fields Meta provides, does the Meta number win over the typed one? Recommended: yes.
4. Which account to test with?
