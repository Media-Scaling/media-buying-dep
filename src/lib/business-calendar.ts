/**
 * The app's business calendar. Timestamps are stored as timestamptz and shown in
 * the viewer's local time; calendar-day rules ("today", month to date, days since
 * the last update, stalled) use this one timezone, the same as
 * private.app_time_zone() in the database (migration 0002).
 */
export const BUSINESS_TIME_ZONE = "America/New_York";

/** YYYY-MM-DD of `now` on the business calendar. */
export function businessDate(now: Date = new Date(), timeZone = BUSINESS_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: "year" | "month" | "day") =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** First day (YYYY-MM-DD) of the business month that contains `now`. */
export function businessMonthStart(now: Date = new Date()) {
  return `${businessDate(now).slice(0, 7)}-01`;
}
