import assert from "node:assert/strict";
import { MIN_PASSWORD_LENGTH, validateNewPassword } from "./auth-password.ts";

assert.equal(MIN_PASSWORD_LENGTH, 8);
assert.equal(validateNewPassword("short", "short"), "Use at least 8 characters.");
assert.equal(validateNewPassword("long-enough", "different"), "The passwords do not match.");
assert.equal(validateNewPassword("long-enough", "long-enough"), null);

console.log("auth password tests passed");
