/**
 * O card de métrica no topo de cada lista (Clients, Commitments, Reports,
 * Pricing, Test Slots, Dashboard).
 *
 * `tone` existe para o caso em que o próprio número é o problema — um total de
 * vencidos, por exemplo. Sem ele o card é neutro, que é o padrão.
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
  const accent =
    tone === "critical"
      ? "border-destructive/25"
      : tone === "attention"
        ? "border-warning/30"
        : "border-border";
  const number =
    tone === "critical" ? "text-destructive" : tone === "attention" ? "text-warning" : "";
  const caption =
    tone === "critical"
      ? "text-destructive"
      : tone === "attention"
        ? "text-warning"
        : "text-muted-foreground";

  return (
    <div className={`rounded-xl border bg-card p-[18px] ${accent}`}>
      <p className={`font-mono text-[11px] uppercase tracking-[0.12em] ${caption}`}>{label}</p>
      <p
        className={`mt-2.5 text-[28px] font-extrabold leading-none tracking-[-0.04em] tabular-nums ${number}`}
      >
        {value}
      </p>
      {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
