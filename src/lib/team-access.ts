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

/** The auth user fields the Team & access screen needs. */
export type AuthUserSummary = {
  id: string;
  invited_at?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  last_sign_in_at?: string | null;
};

/**
 * Reads every auth user page by page (one request per `perPage` users instead of one per
 * user) and returns them by id. Stops at the first page shorter than `perPage`. A failed
 * page throws, so the screen shows an error instead of marking everyone "unavailable".
 */
export async function collectAuthUsers<T extends AuthUserSummary>(
  listPage: (page: number, perPage: number) => Promise<T[]>,
  perPage = 1000,
  maxPages = 50,
): Promise<Map<string, T>> {
  const users = new Map<string, T>();
  for (let page = 1; page <= maxPages; page++) {
    const batch = await listPage(page, perPage);
    for (const user of batch) users.set(user.id, user);
    if (batch.length < perPage) return users;
  }
  throw new Error(`More than ${perPage * maxPages} auth users; raise maxPages.`);
}
