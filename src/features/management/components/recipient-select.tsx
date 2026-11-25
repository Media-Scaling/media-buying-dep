import { amDisplayName, type AccountManager } from "@/lib/am";
import { cn } from "@/lib/utils";

/** Native select of teammates, styled like the other Team controls. */
export function RecipientSelect({
  id,
  value,
  onChange,
  recipients,
  emptyLabel,
  ariaLabel,
  required,
  disabled,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  recipients: readonly AccountManager[];
  emptyLabel: string;
  ariaLabel?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      required={required}
      disabled={disabled}
      className={cn(
        "block h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50",
        className,
      )}
    >
      <option value="">{emptyLabel}</option>
      {recipients.map((recipient) => (
        <option key={recipient.id} value={recipient.id}>
          {amDisplayName(recipient)}
        </option>
      ))}
    </select>
  );
}
