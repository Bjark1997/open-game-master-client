import assert from "node:assert/strict";
import test from "node:test";
import { sessionState } from "../dist/main/odm-api.js";

test("session failures distinguish invalid credentials from temporary and malformed responses", async () => {
  const original = globalThis.fetch;
  try {
    for (const [status, body, expected] of [[401, {}, "rejected"], [403, {}, "rejected"], [429, {}, "unreachable"], [500, {}, "unreachable"], [502, {}, "unreachable"], [200, {}, "unreachable"], [200, { user: null }, "rejected"], [200, { user: { id: 1 } }, "ok"]]) {
      globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
      assert.equal(await sessionState("http://localhost", "token"), expected);
    }
  } finally { globalThis.fetch = original; }
});

test("a lost answer from /api/auth/me reads as unreachable", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
    assert.equal(await sessionState("http://localhost", "token"), "unreachable");
  } finally { globalThis.fetch = original; }
});
