import assert from "node:assert/strict";
import {
  GOOGLE_DISABLED_MESSAGE,
  authExitMessage,
  hasOAuthError,
  oauthErrorMessage,
  parseAuthExitReason,
  parseOAuthCallback,
  parseReturnPath,
  signInErrorMessage,
} from "./auth-access.ts";

assert.equal(parseAuthExitReason("deactivated"), "deactivated");
assert.equal(parseAuthExitReason("unknown"), undefined);
assert.equal(signInErrorMessage("User is banned"), authExitMessage.deactivated);
assert.equal(signInErrorMessage("Invalid login credentials"), "Invalid login credentials");

// Domain hook rejection, returned in the hash.
const domain = parseOAuthCallback(
  "https://app.test/auth/callback#error=access_denied&error_code=signup_disabled&error_description=Only+%40mediascaling.com+accounts+can+access+Media+Buying+Hub.",
);
assert.equal(hasOAuthError(domain), true);
assert.equal(
  oauthErrorMessage(domain),
  "Only @mediascaling.com accounts can access Media Buying Hub.",
);

// Same error in the query string.
const query = parseOAuthCallback(
  "https://app.test/auth/callback?error=server_error&error_description=Only%20%40mediascaling.com%20accounts%20can%20access%20Media%20Buying%20Hub.",
);
assert.equal(
  oauthErrorMessage(query),
  "Only @mediascaling.com accounts can access Media Buying Hub.",
);

// Provider turned off.
assert.equal(
  oauthErrorMessage({
    error: "validation_failed",
    errorDescription: "Unsupported provider: provider is not enabled",
  }),
  GOOGLE_DISABLED_MESSAGE,
);

// Successful implicit redirect and PKCE code.
const ok = parseOAuthCallback("https://app.test/auth/callback#access_token=x&refresh_token=y");
assert.equal(hasOAuthError(ok), false);
assert.equal(parseOAuthCallback("https://app.test/auth/callback?code=abc").code, "abc");
assert.equal(
  oauthErrorMessage({ error: "unexpected", errorDescription: null }),
  "Google sign-in didn't complete. Please try again.",
);

// Return path after sign-in: same-origin paths only.
assert.equal(
  parseReturnPath("/oauth/consent?authorization_id=abc-123"),
  "/oauth/consent?authorization_id=abc-123",
);
assert.equal(parseReturnPath("/clients"), "/clients");
assert.equal(parseReturnPath("https://evil.test/x"), undefined);
assert.equal(parseReturnPath("//evil.test/x"), undefined);
assert.equal(parseReturnPath("/\\evil.test/x"), undefined);
assert.equal(parseReturnPath("javascript:alert(1)"), undefined);
assert.equal(parseReturnPath("/auth?next=/clients"), undefined);
assert.equal(parseReturnPath("/auth/callback"), undefined);
assert.equal(parseReturnPath(42), undefined);
assert.equal(parseReturnPath(""), undefined);

console.log("auth access tests passed");
