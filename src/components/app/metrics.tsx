import { useId, type FocusEvent, type KeyboardEvent, type Ref } from "react";
import { Label } from "@/components/ui/label";
import { MaskedInput } from "@/components/app/masked-input";
import {
  formatIntegerTyping,
  formatMoneyBlur,
  formatMoneyTyping,
  formatPercentTyping,
} from "@/lib/us-format";

export type MetricInputFormat = "money" | "integer" | "percent";

const MASKS: Record<MetricInputFormat, (raw: string) => string> = {
  money: formatMoneyTyping,
  integer: formatIntegerTyping,
  percent: formatPercentTyping,
};

/**
 * A number field that formats in US style as you type: money "$3,100.00"
 * (2 decimals on blur), counts "1,200", percents "12.5%".
 */
export function NumberMaskInput({
  format,
  value,
  onChange,
  ...props
}: {
  format: MetricInputFormat;
  value: string;
  onChange: (value: string) => void;
  id?: string | undefined;
  placeholder?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-required"?: boolean | undefined;
  className?: string | undefined;
  disabled?: boolean | undefined;
  readOnly?: boolean | undefined;
  autoFocus?: boolean | undefined;
  onKeyDown?: ((event: KeyboardEvent<HTMLInputElement>) => void) | undefined;
  onBlur?: ((event: FocusEvent<HTMLInputElement>) => void) | undefined;
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <MaskedInput
      {...props}
      inputMode={format === "integer" ? "numeric" : "decimal"}
      value={value}
      onValueChange={onChange}
      mask={MASKS[format]}
      blurMask={format === "money" ? formatMoneyBlur : undefined}
      className={`tabular-nums ${props.className ?? ""}`}
    />
  );
}

/**
 * A single funnel metric field (Ad spend, Leads, Booked calls, ...) in the report form.
 */
export function MetricInput({
  label,
  value,
  placeholder,
  format,
  readOnly = false,
  note,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string | undefined;
  format: MetricInputFormat;
  readOnly?: boolean;
  /** Small text under the field. */
  note?: string | undefined;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NumberMaskInput
        id={id}
        format={format}
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        readOnly={readOnly}
        aria-describedby={note ? `${id}-note` : undefined}
        className={readOnly ? "bg-fill dark:bg-fill" : undefined}
      />
      {note && (
        <p id={`${id}-note`} className="text-xs text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}
