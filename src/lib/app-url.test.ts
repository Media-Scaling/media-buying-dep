import assert from "node:assert/strict";
import { authRedirectUrl, resolveAppUrl } from "./app-url.ts";

assert.equal(
  resolveAppUrl({ APP_URL: "https://operations.example.com/", NODE_ENV: "production" }),
  "https://operations.example.com",
);

assert.equal(
  resolveAppUrl({ VERCEL_PROJECT_PRODUCTION_URL: "operations.vercel.app", NODE_ENV: "production" }),
  "https://operations.vercel.app",
);

assert.equal(
  resolveAppUrl({ VERCEL_URL: "operations-preview.vercel.app" }),
  "https://operations-preview.vercel.app",
);

assert.equal(
  resolveAppUrl({ NODE_ENV: "development" }, "http://127.0.0.1:8081"),
  "http://127.0.0.1:8081",
);

assert.throws(
  () => resolveAppUrl({ APP_URL: "http://operations.example.com", NODE_ENV: "production" }),
  /HTTPS/,
);

assert.throws(
  () => resolveAppUrl({ APP_URL: "https://operations.example.com/login", NODE_ENV: "production" }),
  /without a path or query/,
);

assert.throws(() => resolveAppUrl({ NODE_ENV: "production" }), /APP_URL/);

assert.equal(
  authRedirectUrl("https://operations.example.com", "/auth/set-password"),
  "https://operations.example.com/auth/set-password",
);

console.log("app URL tests passed");
