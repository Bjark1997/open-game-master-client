// The signature one of the project's own releases puts on its tunnel broker
// requests (src/shared/broker-signature.ts): its exact words, every broker
// call the desktop shell makes carrying it, the world the shell starts
// being handed the key, and the script the release workflow stamps the key
// in with. The repository itself must hold no key.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildSignature, signedHeaders, SIGNATURE_HEADER } from "../dist/shared/broker-signature.js";
import { dropTables, publishTables, resolveTable } from "../dist/main/table-registry.js";
import { QuickTunnel } from "../dist/main/tunnel.js";

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const KEY = `apps1.${"a1".repeat(32)}`;
const BROKER = "https://broker.opengamemaster.com";

// What the broker computes for a request (workers/tunnel-broker/src/
// signature.js in the server repo, whose own checks read this same header).
function expected(method, url, seconds) {
  const digest = createHmac("sha256", KEY.split(".")[1])
    .update(`v1\n${seconds}\n${method}\n${new URL(url).pathname}`)
    .digest("hex");
  return `v1:apps1:${seconds}:${digest}`;
}

function verifies(method, url, header) {
  const seconds = /^v1:apps1:(\d+):[a-f0-9]{64}$/.exec(header ?? "")?.[1];
  return Boolean(seconds) && Math.abs(Date.now() / 1000 - Number(seconds)) < 60 && header === expected(method, url, seconds);
}

// A release's key is fixed when it is built; the checks set it the way the
// stamp does, on the compiled module every caller reads it from.
const buildKey = createRequire(import.meta.url)("../dist/shared/build-key.js");
async function asRelease(fn) {
  buildKey.BROKER_BUILD_KEY = KEY;
  try {
    return await fn();
  } finally {
    buildKey.BROKER_BUILD_KEY = "";
  }
}

async function withFetch(reply, fn) {
  const original = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method ?? "GET", headers: init.headers ?? {} });
    return reply(String(url), init);
  };
  try {
    await fn(seen);
  } finally {
    globalThis.fetch = original;
  }
}

test("the signature is an HMAC over the time, the method and the path, named by its key", async () => {
  const now = 1_800_000_000_000;
  assert.equal(await buildSignature(KEY, "put", `${BROKER}/table/ABCD2345?x=1`, now), expected("PUT", `${BROKER}/table/ABCD2345`, 1_800_000_000));
  assert.notEqual(await buildSignature(KEY, "GET", `${BROKER}/table/ABCD2345`, now), await buildSignature(KEY, "PUT", `${BROKER}/table/ABCD2345`, now));
  assert.notEqual(await buildSignature(KEY, "GET", `${BROKER}/turn`, now), await buildSignature(KEY, "GET", `${BROKER}/session`, now));
});

test("no key, or a value that is not one, signs nothing and leaves the headers alone", async () => {
  for (const key of ["", "apps1", "apps1.short", "a1".repeat(32), `Apps 1.${"a1".repeat(32)}`]) {
    assert.equal(await buildSignature(key, "GET", `${BROKER}/turn`), "", JSON.stringify(key));
  }
  const headers = { "x-table-secret": "s" };
  assert.equal(await signedHeaders("GET", `${BROKER}/turn`, headers), headers, "this repository's build has no key");
  assert.deepEqual(await signedHeaders("GET", "not a url", headers, KEY), headers, "a request that cannot be signed still goes out");
  const signed = await signedHeaders("DELETE", `${BROKER}/session/ABCD1234`, headers, KEY);
  assert.equal(signed["x-table-secret"], "s");
  assert.ok(verifies("DELETE", `${BROKER}/session/ABCD1234`, signed[SIGNATURE_HEADER]));
});

test("a release signs every room code request; a build from a clone sends them bare", async () => {
  const reply = async () => new Response(JSON.stringify({ url: "https://play-abcd1234.opengamemaster.com" }), { status: 200 });
  const secretFor = () => "0123456789abcdef0123";
  const url = "https://play-abcd1234.opengamemaster.com";
  await withFetch(reply, async (seen) => {
    await publishTables({ codes: ["ABCD2345"], url, secretFor });
    await resolveTable("ABCD2345");
    await dropTables({ codes: ["ABCD2345"], secretFor });
    assert.deepEqual(seen.map((call) => call.method), ["PUT", "GET", "DELETE"]);
    for (const call of seen) assert.equal(SIGNATURE_HEADER in call.headers, false, call.method);
  });
  await asRelease(() =>
    withFetch(reply, async (seen) => {
      await publishTables({ codes: ["ABCD2345"], url, secretFor });
      assert.equal(await resolveTable("ABCD2345"), url);
      await dropTables({ codes: ["ABCD2345"], secretFor });
      assert.deepEqual(seen.map((call) => call.method), ["PUT", "GET", "DELETE"]);
      for (const call of seen) {
        assert.equal(call.url, `${BROKER}/table/ABCD2345`);
        assert.ok(verifies(call.method, call.url, call.headers[SIGNATURE_HEADER]), `${call.method} is signed for itself`);
      }
      assert.equal(seen[0].headers["x-table-secret"], secretFor(), "the claim still travels with it");
      assert.equal(seen[0].headers["content-type"], "application/json");
    }),
  );
});

test("a release signs the named address it asks for and the one it hands back", async () => {
  const session = { code: "ABCD1234", hostname: "play-abcd1234.opengamemaster.com", tunnelToken: "token", secret: "secret" };
  const reply = async () => new Response(JSON.stringify(session), { status: 200 });
  await asRelease(() =>
    withFetch(reply, async (seen) => {
      const tunnel = new QuickTunnel("unused", "unused");
      tunnel.session = await tunnel.requestBrokerSession(3210);
      assert.equal(tunnel.session.code, "ABCD1234");
      await tunnel.releaseBrokerSession();
      assert.deepEqual(seen.map((call) => `${call.method} ${call.url}`), [`POST ${BROKER}/session`, `DELETE ${BROKER}/session/ABCD1234`]);
      for (const call of seen) assert.ok(verifies(call.method, call.url, call.headers[SIGNATURE_HEADER]), call.method);
      assert.equal(seen[1].headers["x-session-secret"], "secret");
    }),
  );
});

test("the repository holds no key", () => {
  const source = fs.readFileSync(path.join(repo, "src", "shared", "build-key.ts"), "utf8");
  assert.match(source, /export const BROKER_BUILD_KEY: string = "";/);
});

test("the release workflow's stamp writes the key in, and only a key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-stamp-"));
  const file = path.join(dir, "build-key.ts");
  const original = fs.readFileSync(path.join(repo, "src", "shared", "build-key.ts"), "utf8");
  const stamp = (env) =>
    spawnSync(process.execPath, [path.join(repo, "scripts", "stamp-build-key.mjs"), file], {
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
    });
  try {
    fs.writeFileSync(file, original);
    const bare = stamp({});
    assert.equal(bare.status, 0);
    assert.match(bare.stdout, /unsigned/);
    assert.equal(fs.readFileSync(file, "utf8"), original, "a build with no key is left as the repository has it");

    const required = stamp({ OGM_BROKER_KEY_REQUIRED: "true" });
    assert.equal(required.status, 1, "the project's own release does not go out unsigned by accident");

    const junk = stamp({ OGM_BROKER_KEY: 'x"; process.exit(); "' });
    assert.equal(junk.status, 1);
    assert.equal(fs.readFileSync(file, "utf8"), original);

    const stamped = stamp({ OGM_BROKER_KEY: KEY });
    assert.equal(stamped.status, 0);
    assert.equal((stamped.stdout + stamped.stderr).includes(KEY.split(".")[1]), false, "the log names the key, never shows it");
    assert.match(fs.readFileSync(file, "utf8"), new RegExp(`export const BROKER_BUILD_KEY: string = "${KEY}";`));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
