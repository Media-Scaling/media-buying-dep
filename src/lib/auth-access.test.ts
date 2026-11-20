import assert from "node:assert/strict";
import { authExitMessage, parseAuthExitReason, signInErrorMessage } from "./auth-access.ts";

assert.equal(parseAuthExitReason("deactivated"), "deactivated");
assert.equal(parseAuthExitReason("unknown"), undefined);
assert.equal(signInErrorMessage("User is banned"), authExitMessage.deactivated);
assert.equal(signInErrorMessage("Invalid login credentials"), "Invalid login credentials");

console.log("auth access tests passed");
