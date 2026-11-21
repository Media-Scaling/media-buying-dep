import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * A single funnel metric field (Spend, Leads, Booked calls, ...) in the report form.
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
