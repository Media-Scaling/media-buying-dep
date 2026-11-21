import type { ClientPhase } from "@/lib/am";

/**
 * The status colors of the design system. One meaning each:
 * green = approved/live, blue = sent/in progress, amber = waiting/attention,
 * violet = being built, grey = not started/paused. Red is for errors only.
 */
export type Tone = "green" | "blue" | "amber" | "violet" | "grey" | "red";

/** Chip / cell classes: tinted background + saturated text. */
export const toneClass: Record<Tone, string> = {
  green: "bg-success-soft text-success",
  blue: "bg-info-soft text-info",
  amber: "bg-warning-soft text-warning",
  violet: "bg-violet-soft text-violet",
  grey: "bg-grey-soft text-muted-foreground",
  red: "bg-destructive-soft text-destructive",
};

/** Solid fill (bars, legend squares). */
export const toneFill: Record<Tone, string> = {
  green: "bg-success",
  blue: "bg-info",
  amber: "bg-warning",
  violet: "bg-violet",
  grey: "bg-grey/45",
  red: "bg-destructive",
};

/** Delivery stage colors: building stages violet, client approval amber, live stages green. */
export const phaseTone: Record<ClientPhase, Tone> = {
  Onboarding: "blue",
  Build: "violet",
  Approval: "amber",
  Editing: "violet",
  "Go live": "green",
  Optimize: "green",
  Scale: "green",
  Paused: "grey",
};
