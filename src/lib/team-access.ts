export type TeamAccessState = "pending" | "active" | "deactivated" | "unavailable";

export type TeamAccessStatus = {
  profileId: string;
  state: TeamAccessState;
  invitedAt: string | null;
  confirmedAt: string | null;
  lastSignInAt: string | null;
};

export function teamAccessState(input: {
  isActive: boolean;
  authUserExists: boolean;
  confirmedAt?: string | null;
  invitedAt?: string | null;
}): TeamAccessState {
  if (!input.isActive) return "deactivated";
  if (!input.authUserExists) return "unavailable";
  if (input.confirmedAt) return "active";
  return "pending";
}
