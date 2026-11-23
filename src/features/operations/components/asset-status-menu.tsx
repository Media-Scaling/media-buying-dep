import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { SETUP_STATUS, type SetupStatus, setupStatusFill, setupStatusTone } from "../model/setup";

/**
 * A status pill that opens a menu of the 5 asset statuses. Used by the
 * cross-client grid (compact cell) and the client's Assets tab.
 */
export function AssetStatusMenu({
  status,
  label,
  onChange,
  variant = "pill",
  disabled = false,
  readOnly = false,
}: {
  status: SetupStatus | null;
  /** Accessible name, e.g. "Intro deck for Acme". */
  label: string;
  onChange: (status: SetupStatus) => Promise<unknown> | void;
  variant?: "pill" | "cell";
  disabled?: boolean;
  /** Viewer: a static status pill, no menu. */
  readOnly?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const current = status ?? "Not started";

  async function choose(next: SetupStatus) {
    if (next === current) return;
    setSaving(true);
    try {
      await onChange(next);
    } finally {
      setSaving(false);
    }
  }

  const pillClass = cn(
    "inline-flex items-center justify-between gap-1 font-semibold whitespace-nowrap",
    setupStatusTone[current],
    variant === "cell"
      ? "h-9 w-full rounded-lg px-2 text-[11.5px]"
      : "h-8 min-w-[132px] rounded-full px-3 text-xs",
  );

  if (readOnly) {
    return (
      <span className={pillClass} aria-label={`${label}: ${current}`} title={current}>
        <span className="truncate">{current}</span>
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled || saving}>
        <button
          type="button"
          aria-label={`${label}: ${current}. Change status`}
          className={cn(
            "inline-flex items-center justify-between gap-1 font-semibold whitespace-nowrap transition-[filter,opacity] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 dark:hover:brightness-125",
            setupStatusTone[current],
            variant === "cell"
              ? "h-9 w-full rounded-lg px-2 text-[11.5px]"
              : "h-8 min-w-[132px] rounded-full px-3 text-xs",
            saving && "animate-pulse",
          )}
        >
          <span className="truncate">{current}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuLabel className="font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
          Set status
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {SETUP_STATUS.map((option) => (
          <DropdownMenuItem key={option} onSelect={() => void choose(option)} className="gap-2">
            <span
              aria-hidden="true"
              className={cn("size-2.5 rounded-[3px]", setupStatusFill[option])}
            />
            <span className="flex-1">{option}</span>
            {option === current && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
