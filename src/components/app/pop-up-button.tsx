import { ChevronsUpDown } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The macOS pop-up button face: "Label" in secondary, the value in 600 weight
 * and an up/down chevron, on a white control with a hairline shadow. Use it as
 * a trigger for any popover (PopUpButton below, or a custom panel such as the
 * period comparison menu of a later step).
 */
export const PopUpButtonFace = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    label: string;
    value: ReactNode;
    active?: boolean | undefined;
  }
>(function PopUpButtonFace({ label, value, active, className, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        "inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-lg bg-card pr-2 pl-3 text-[13px] shadow-control transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none data-[state=open]:ring-[3px] data-[state=open]:ring-ring dark:bg-elevated",
        active && "shadow-[0_0_0_1px_var(--primary)]",
        className,
      )}
      {...props}
    >
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate font-semibold">{value}</span>
      <ChevronsUpDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
});

export type PopUpOption = { value: string; label: string };

/**
 * Filter pop-up button: pick one value from a menu. The empty value means
 * "all" and is listed first, then a separator and the options.
 */
export function PopUpButton({
  label,
  value,
  onChange,
  options,
  allLabel = "All",
  align = "start",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<PopUpOption>;
  allLabel?: string;
  align?: "start" | "end";
}) {
  const current = options.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PopUpButtonFace
          label={label}
          value={current?.label ?? allLabel}
          active={Boolean(value)}
          aria-label={`${label}: ${current?.label ?? allLabel}`}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="max-h-80 min-w-48">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          <DropdownMenuRadioItem value="">{allLabel}</DropdownMenuRadioItem>
          {options.length > 0 && <DropdownMenuSeparator />}
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
