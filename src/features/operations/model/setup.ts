export const SETUP_STATUS = ["Pending", "OK", "Issue"] as const;
export type SetupStatus = (typeof SETUP_STATUS)[number];

export const setupStatusTone: Record<SetupStatus, string> = {
  Pending: "bg-warning-soft text-warning",
  OK: "bg-success-soft text-success",
  Issue: "bg-destructive-soft text-destructive",
};

export const SETUP_STEPS = [
  "shopify",
  "domain",
  "stripe",
  "ad_account",
  "business_manager",
  "pixel",
  "capi",
  "facebook_page",
  "slack",
  "tracking_e2e",
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export const setupStepLabel: Record<SetupStep, string> = {
  shopify: "Shopify",
  domain: "Domain",
  stripe: "Stripe",
  ad_account: "Ad account",
  business_manager: "Business Manager",
  pixel: "Pixel",
  capi: "CAPI",
  facebook_page: "Facebook page",
  slack: "Slack channel",
  tracking_e2e: "Tracking + checkout",
};

export const setupStepShort: Record<SetupStep, string> = {
  shopify: "Shop",
  domain: "Dom",
  stripe: "Strp",
  ad_account: "Acct",
  business_manager: "BM",
  pixel: "Pxl",
  capi: "CAPI",
  facebook_page: "Page",
  slack: "Slack",
  tracking_e2e: "E2E",
};

export type SetupCheck = {
  id: string;
  client_id: string;
  step: SetupStep;
  status: SetupStatus;
  notes: string | null;
  checked_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SetupSummaryRow = {
  client_id: string;
  steps_ok: number;
  steps_issue: number;
  steps_pending: number;
} & Record<SetupStep, SetupStatus | null>;
