export const AUTH_EXIT_REASONS = ["deactivated", "access-denied", "session-expired"] as const;

export type AuthExitReason = (typeof AUTH_EXIT_REASONS)[number];

export function parseAuthExitReason(value: unknown): AuthExitReason | undefined {
  return AUTH_EXIT_REASONS.find((reason) => reason === value);
}

export const authExitMessage: Record<AuthExitReason, string> = {
  deactivated: "Your account has been deactivated. Contact a manager to restore access.",
  "access-denied": "Your account is not authorized to access this workspace.",
  "session-expired": "Your session has expired. Sign in again to continue.",
};

export function signInErrorMessage(message: string) {
  return /banned|disabled|deactivated/i.test(message) ? authExitMessage.deactivated : message;
}
