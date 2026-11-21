import type { Database } from "@/integrations/supabase/types";

/**
 * Ad tests / idea bank (table ad_tests). Kept under the old "test slot" module
 * names until the front-end pass renames the screens.
 */
type Enums = Database["public"]["Enums"];

export const AD_TEST_STATUS = [
  "Idea",
  "Briefed",
  "In production",
  "Live",
  "Paused",
  "Winner",
  "Loser",
] as const;
export type AdTestStatus = Enums["ad_test_status"];

export const AWARENESS_LEVELS = [
  "Unaware",
  "Problem aware",
  "Solution aware",
  "Product aware",
  "Most aware",
] as const;
export type AwarenessLevel = Enums["awareness_level"];

export const AD_FORMATS = ["Video", "Image", "Carousel"] as const;
export type AdFormat = Enums["ad_format"];

export const adTestStatusTone: Record<AdTestStatus, string> = {
  Idea: "bg-muted text-muted-foreground",
  Briefed: "bg-primary-soft text-primary",
  "In production": "bg-warning-soft text-warning",
  Live: "bg-success-soft text-success",
  Paused: "bg-muted text-muted-foreground",
  Winner: "bg-success-soft text-success",
  Loser: "bg-destructive-soft text-destructive",
};

export type TestSlot = Database["public"]["Tables"]["ad_tests"]["Row"];
export type AdTest = TestSlot;
export type AdTestWithClient = AdTest & { client_name: string };

/** Ideas not yet running. */
export function adTestIsBacklog(test: Pick<AdTest, "status">) {
  return test.status === "Idea" || test.status === "Briefed" || test.status === "In production";
}
