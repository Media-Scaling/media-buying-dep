import { StatCard } from "@/components/app/stat-card";

/**
 * The metric card at the top of a list (Clients, Reports, Ad tests, ...).
 * Same look as StatCard; kept for its existing API.
 *
 * `tone` is for when the number itself is the problem (an overdue total, for
 * example). Without it the card is neutral, which is the default.
 */
export function SummaryCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
  tone?: "critical" | "attention" | undefined;
}) {
  return <StatCard label={label} value={value} hint={hint} tone={tone ?? "neutral"} />;
}
