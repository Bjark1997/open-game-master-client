import assert from "node:assert/strict";
import test from "node:test";
import { loginForToken, sessionState } from "../dist/main/odm-api.js";

test("session failures distinguish invalid credentials from temporary and malformed responses", async () => {
  const original = globalThis.fetch;
  try {
    for (const [status, body, expected] of [[401, {}, "rejected"], [429, {}, "unreachable"], [500, {}, "unreachable"], [200, {}, "unreachable"], [200, { user: null }, "rejected"]]) {
      globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
      assert.equal(await sessionState("http://localhost", "token"), expected);
    }
  } finally { globalThis.fetch = original; }
});

test("login exposes Retry-After to the owner entry flow", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('{}', { status: 429, headers: { "Retry-After": "12" } });
    await assert.rejects(loginForToken("http://localhost", "owner", "password"), (error) => error.status === 429 && error.retryAfter === "12");
  } finally { globalThis.fetch = original; }
});
