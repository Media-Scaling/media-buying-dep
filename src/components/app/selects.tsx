import { Label } from "@/components/ui/label";
import { AccountManager, amDisplayName } from "@/lib/am";

const selectClass =
  "h-9 w-full cursor-pointer rounded-lg bg-card px-2.5 text-[13px] shadow-control focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none dark:bg-fill";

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
      className="h-8 cursor-pointer rounded-lg bg-card px-2.5 text-[13px] font-medium shadow-control focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none dark:bg-elevated"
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
