import { ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";

export type SegmentedOption = { value: string; label: string; count?: number | undefined };

/**
 * Apple segmented control: one choice from a short list. The track is the
 * neutral fill; the selected segment is a raised white (dark: grey) pill.
 * Scrolls sideways inside itself on narrow screens.
 */
export function SegmentedControl({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  function moveSelection(index: number, step: number) {
    const next = options[(index + step + options.length) % options.length];
    if (next) onChange(next.value);
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "flex max-w-full overflow-x-auto rounded-[9px] bg-fill p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (!options.some((o) => o.value === value) && index === 0) ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                moveSelection(index, 1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                moveSelection(index, -1);
              }
            }}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] px-3.5 text-[13px] whitespace-nowrap text-foreground transition-[background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none",
              active ? "bg-segment font-semibold shadow-segment" : "font-medium hover:bg-fill",
            )}
          >
            {option.label}
            {option.count !== undefined && (
              <span className="text-xs text-muted-foreground tabular-nums">{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Previous name of SegmentedControl; same component. */
export const Segmented = SegmentedControl;

/**
 * Filter pop-up button over a native select (robust on phones and with
 * screen readers): secondary label, the chosen value in 600 weight and an
 * up/down chevron. Same look as PopUpButton.
 */
export function PillSelect({
  label,
  value,
  onChange,
  options,
  allLabel,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  /** Text of the empty option in the open list; the closed button shows "All". */
  allLabel: string;
}) {
  return (
    <label
      className={cn(
        "relative inline-flex h-8 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg bg-card pr-7 pl-3 text-[13px] shadow-control transition-shadow focus-within:ring-[3px] focus-within:ring-ring dark:bg-elevated",
        value && "shadow-[0_0_0_1px_var(--primary)]",
      )}
    >
      <span className="shrink-0 text-muted-foreground">{shortLabel(label)}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 cursor-pointer appearance-none truncate bg-transparent font-semibold text-foreground outline-none"
      >
        <option value="">{value ? allLabel : "All"}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronsUpDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-muted-foreground"
      />
    </label>
  );
}

/** "Client Partner" reads as "Partner" in a compact filter, as in the approved mockups. */
function shortLabel(label: string) {
  return label === "Client Partner" ? "Partner" : label;
}
