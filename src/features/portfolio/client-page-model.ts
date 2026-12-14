import type { TablesUpdate } from "@/integrations/supabase/types";
import {
  CLIENT_OFFERS,
  CLIENT_PHASES,
  ONBOARDING_FORM_STATUS,
  type ClientPhase,
} from "../../lib/am.ts";
import { formatRoasValue } from "../../lib/format.ts";
import { parseUsNumber } from "../../lib/us-format.ts";
import {
  EXPECTED_LAUNCH_MAX,
  EXPECTED_LAUNCH_MIN,
  LAUNCHED_ON_MAX,
  LAUNCHED_ON_MIN,
} from "./launch-model.ts";
import { formatDaysInStage } from "./today-model.ts";

/**
 * Client page (C14): tab names, the stage track, the meta line under it, the
 * "This month" figures, the Links group and single-field saves of the Details
 * group. Pure (no React, no Supabase), so tests run with
 * `node --experimental-strip-types`. Every count and day number comes from
 * client_overview; nothing here recomputes a business rule.
 */

export const CLIENT_PAGE_SECTIONS = [
  ["overview", "Overview"],
  ["requirements", "Requirements"],
  ["ad-tests", "Ad tests"],
  ["results", "Results"],
  ["activity", "Activity"],
] as const;

export type ClientPageSection = (typeof CLIENT_PAGE_SECTIONS)[number][0];

/** Tab names used before C14, still accepted in `?section=` (bookmarks, old links). */
const LEGACY_SECTIONS: Record<string, ClientPageSection> = {
  summary: "overview",
  assets: "requirements",
  performance: "results",
};

/** The tab a `?section=` value opens, or undefined for a missing or unknown value. */
export function clientSectionFromSearch(value: unknown): ClientPageSection | undefined {
  if (typeof value !== "string") return undefined;
  const current = CLIENT_PAGE_SECTIONS.find(([section]) => section === value);
  if (current) return current[0];
  return Object.hasOwn(LEGACY_SECTIONS, value) ? LEGACY_SECTIONS[value] : undefined;
}

export type TrackStage = Exclude<ClientPhase, "Paused">;

/** The 7 delivery stages in order (Paused is outside the track). */
export const TRACK_STAGES = CLIENT_PHASES.filter(
  (phase): phase is TrackStage => phase !== "Paused",
);

export type StageStepState = "done" | "current" | "upcoming";

/** One step per delivery stage; a paused client has every step upcoming. */
export function stageTrackSteps(
  phase: ClientPhase,
): Array<{ stage: TrackStage; state: StageStepState }> {
  const current = TRACK_STAGES.indexOf(phase as TrackStage);
  return TRACK_STAGES.map((stage, index) => {
    let state: StageStepState = "upcoming";
    if (current >= 0 && index < current) state = "done";
    if (index === current) state = "current";
    return { stage, state };
  });
}

/** "today", "yesterday" or "3 days ago", from client_overview.days_since_update. */
export function updatedAgo(daysSinceUpdate: number | null | undefined) {
  if (daysSinceUpdate == null || !Number.isFinite(daysSinceUpdate)) return null;
  if (daysSinceUpdate <= 0) return "today";
  if (daysSinceUpdate === 1) return "yesterday";
  return `${daysSinceUpdate} days ago`;
}

export type StageMetaInput = {
  phase: ClientPhase;
  stage_requirements_done: number;
  stage_requirements_total: number;
  days_in_stage: number | null;
  days_since_update: number | null;
};

/**
 * The line under the stage track:
 * "Build · 2 of 4 approved · in this stage for 11 days · updated today",
 * "Go live · moves manually · ..." for a stage without requirements and
 * "Paused · updated 3 days ago" for a paused client.
 */
export function stageMetaLine(row: StageMetaInput) {
  const ago = updatedAgo(row.days_since_update);
  const updated = ago ? `updated ${ago}` : null;
  if (row.phase === "Paused") return updated ? `Paused · ${updated}` : "Paused";
  const parts: string[] = [row.phase];
  parts.push(
    row.stage_requirements_total > 0
      ? `${row.stage_requirements_done} of ${row.stage_requirements_total} approved`
      : "moves manually",
  );
  const days = formatDaysInStage(row.days_in_stage);
  if (days) parts.push(`in this stage for ${days}`);
  if (updated) parts.push(updated);
  return parts.join(" · ");
}

const WHOLE_MONEY = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const WHOLE_NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function finiteOrNull(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export type MonthFigureInput = {
  mtd_spend: number | null;
  mtd_revenue: number | null;
  mtd_roas: number | null;
  mtd_sales: number | null;
};

/** "This month" on the Overview tab; "—" when no counted report filled the field. */
export function monthFigures(row: MonthFigureInput | null | undefined) {
  const money = (value: number | null | undefined) => {
    const number = finiteOrNull(value);
    return number === null ? "—" : WHOLE_MONEY.format(number);
  };
  const sales = finiteOrNull(row?.mtd_sales);
  return [
    { label: "Ad spend", value: money(row?.mtd_spend) },
    { label: "Revenue", value: money(row?.mtd_revenue) },
    { label: "ROAS", value: formatRoasValue(row?.mtd_roas ?? null) },
    { label: "Sales", value: sales === null ? "—" : WHOLE_NUMBER.format(sales) },
  ];
}

export type ClientLink = { label: string; href: string | null };

const URL_PATTERN = /(https?:\/\/\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*)/i;

function hostOf(href: string) {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return href;
  }
}

/**
 * The free-text `links` field as rows, one per non-empty line. "Drive folder:
 * https://..." becomes { label: "Drive folder", href }; a bare URL is labelled
 * with its host; a line with no URL is kept as text (href null).
 */
export function parseClientLinks(text: string | null | undefined): ClientLink[] {
  return (text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = URL_PATTERN.exec(line);
      if (!match) return { label: line, href: null };
      const raw = match[0].replace(/[),.;]+$/, "");
      const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      const before = line
        .slice(0, match.index)
        .replace(/[\s:|·–—-]+$/, "")
        .trim();
      return { label: before || hostOf(href), href };
    });
}

/** Client fields the Details and Links groups edit, one at a time. */
export type ClientFieldKey =
  | "name"
  | "business"
  | "client_partner_id"
  | "assigned_am_id"
  | "status_id"
  | "phase"
  | "offer"
  | "niche_id"
  | "ticket"
  | "close_model_id"
  | "crm_id"
  | "monthly_ad_budget"
  | "ad_account_id"
  | "onboarding_form"
  | "links"
  | "expected_launch_date"
  | "launched_on";

export type ClientFieldUpdate =
  { ok: true; payload: TablesUpdate<"clients"> } | { ok: false; error: string };

function isOneOf<T extends string>(options: readonly T[], value: string): value is T {
  return (options as readonly string[]).includes(value);
}

type AmountUpdate = { ok: true; value: number | null } | { ok: false; error: string };

/** Money field: empty = not set, otherwise a non-negative US amount. */
function amountUpdate(text: string): AmountUpdate {
  if (!text) return { ok: true, value: null };
  const value = parseUsNumber(text);
  if (value === null) return { ok: false, error: "Enter an amount like $5,000.00." };
  if (value < 0) return { ok: false, error: "Amounts can't be negative." };
  return { ok: true, value };
}

/**
 * The clients payload for one edited field, with the same rules as the client
 * form (empty = not set, money in US format, list fields store the entry id),
 * or the message to show when the value can't be saved.
 */
export function clientFieldUpdate(key: ClientFieldKey, raw: string): ClientFieldUpdate {
  const text = raw.trim();
  switch (key) {
    case "name":
      return text
        ? { ok: true, payload: { name: text } }
        : { ok: false, error: "Client name is required." };
    case "status_id":
      return text
        ? { ok: true, payload: { status_id: text } }
        : { ok: false, error: "Pick a status." };
    case "phase":
      return isOneOf(CLIENT_PHASES, text)
        ? { ok: true, payload: { phase: text } }
        : { ok: false, error: "Pick a stage." };
    case "offer":
      if (!text) return { ok: true, payload: { offer: null } };
      return isOneOf(CLIENT_OFFERS, text)
        ? { ok: true, payload: { offer: text } }
        : { ok: false, error: "Pick an offer." };
    case "onboarding_form":
      if (!text) return { ok: true, payload: { onboarding_form: null } };
      return isOneOf(ONBOARDING_FORM_STATUS, text)
        ? { ok: true, payload: { onboarding_form: text } }
        : { ok: false, error: "Pick an onboarding form status." };
    case "ticket": {
      const amount = amountUpdate(text);
      return amount.ok ? { ok: true, payload: { ticket: amount.value } } : amount;
    }
    case "monthly_ad_budget": {
      const amount = amountUpdate(text);
      return amount.ok ? { ok: true, payload: { monthly_ad_budget: amount.value } } : amount;
    }
    case "client_partner_id":
      return { ok: true, payload: { client_partner_id: text || null } };
    case "assigned_am_id":
      return { ok: true, payload: { assigned_am_id: text || null } };
    case "niche_id":
      return { ok: true, payload: { niche_id: text || null } };
    case "close_model_id":
      return { ok: true, payload: { close_model_id: text || null } };
    case "crm_id":
      return { ok: true, payload: { crm_id: text || null } };
    case "business":
      return { ok: true, payload: { business: text || null } };
    case "ad_account_id":
      return { ok: true, payload: { ad_account_id: text || null } };
    case "links":
      return { ok: true, payload: { links: text || null } };
    case "expected_launch_date": {
      const date = dateUpdate(
        text,
        EXPECTED_LAUNCH_MIN,
        EXPECTED_LAUNCH_MAX,
        "The expected ads launch must be between 2020-01-01 and 2099-12-31.",
      );
      return date.ok ? { ok: true, payload: { expected_launch_date: date.value } } : date;
    }
    case "launched_on": {
      const date = dateUpdate(
        text,
        LAUNCHED_ON_MIN,
        LAUNCHED_ON_MAX,
        "The ads live date must be between 2020-01-01 and 2099-12-31.",
      );
      return date.ok ? { ok: true, payload: { launched_on: date.value } } : date;
    }
  }
}

type DateUpdate = { ok: true; value: string | null } | { ok: false; error: string };

/**
 * Date field (date input value, YYYY-MM-DD): empty = not set (clears it),
 * otherwise a real date inside the range the database accepts.
 */
function dateUpdate(text: string, min: string, max: string, rangeError: string): DateUpdate {
  if (!text) return { ok: true, value: null };
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    return { ok: false, error: "Enter a full date." };
  }
  if (text < min || text > max) return { ok: false, error: rangeError };
  return { ok: true, value: text };
}
