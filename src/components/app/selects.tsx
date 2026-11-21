import { Label } from "@/components/ui/label";
import { AccountManager, amDisplayName } from "@/lib/am";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

/**
 * Toolbar filter: an unlabeled select whose empty option reads "<placeholder>: all".
 */
export function FilterSelect({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  placeholder: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-md border border-input bg-background px-2 text-sm"
    >
      <option value="">{placeholder}: all</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

/**
 * Form field: a label stacked on a select, for a fixed set of options.
 */
export function LabeledSelect({
  label,
  value,
  onChange,
  options,
  emptyLabel,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  /** When set, adds an empty option (stored as null) with this text. */
  emptyLabel?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={selectClass}>
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Internal owner picker (an app user, not the Client Partner). Empty value means no owner.
 */
export function AmSelect({
  value,
  onChange,
  accountManagers,
}: {
  value: string;
  onChange: (v: string) => void;
  accountManagers: AccountManager[];
}) {
  return (
    <div className="space-y-1.5">
      <Label>Owner</Label>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={selectClass}>
        <option value="">No owner</option>
        {accountManagers.map((am) => (
          <option key={am.id} value={am.id}>
            {amDisplayName(am)}
          </option>
        ))}
      </select>
    </div>
  );
}
