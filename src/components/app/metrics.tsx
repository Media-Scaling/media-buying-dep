import { Chip } from "@/components/app/chip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { roasFlag, roasFlagLabel, roasFlagTone } from "@/lib/am";
import { formatRoasValue } from "@/lib/format";

/**
 * A single funnel metric field (Spend, CTR, ATC, ...) in the report form.
 */
export function MetricInput({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/**
 * ROAS value flagged against the monthly target (below / at / above).
 */
export function RoasBadge({ roas }: { roas: number | null }) {
  const flag = roasFlag(roas);
  if (!flag) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <Chip tone={roasFlagTone[flag]}>
      {formatRoasValue(roas)} · {roasFlagLabel[flag]}
    </Chip>
  );
}
