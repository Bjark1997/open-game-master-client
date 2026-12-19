// The desktop's device world (src/main/local-server.ts) around a stand-in
// server: a start unpacks the payload and the world answers; a tree that
// lost a file since is rebuilt once, on its own, when the start fails and
// the payload's manifest finds the damage, with the installed world packs
// carried across; a start that fails for any other reason is reported as it
// is, the tree left alone; and the repair Settings asks for by hand puts a
// torn file back, keeps the player's folders, and wakes the world again
// only when it was awake. The stand-in is a Node script answering
// /api/health, started the way the real server is (process.execPath in Node
// mode, which is node itself under the test runner). It loads one of its
// packages through a hashed alias the way the real server loads its
// externals (run-tree.ts), so a start whose aliases do not reach their
// packages fails the way server issue #280 did.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import { LocalServer } from "../dist/main/local-server.js";
import { writePayloadManifest } from "../dist/main/payload-manifest.js";
import { MARKER } from "../dist/main/payload-store.js";
import { ALIASES_FILE, MODULES_DIR } from "../dist/main/run-tree.js";

const ALIAS = "stemmer-0123456789abcdef";
const SERVER = `
const http = require("node:http");
require("${ALIAS}");
if (process.env.ODM_TEST_EXIT) process.exit(Number(process.env.ODM_TEST_EXIT));
if (process.env.ODM_TEST_ENV_FILE) require("node:fs").writeFileSync(process.env.ODM_TEST_ENV_FILE, JSON.stringify(process.env));
http
  .createServer((req, res) => {
    res.statusCode = req.url === "/api/health" ? 200 : 404;
    res.end("ok");
  })
  .listen(Number(process.env.PORT), process.env.HOSTNAME);
`;
const HELPER = "module.exports = 1;\n";

async function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-local-server-"));
  const payload = path.join(dir, "payload");
  fs.mkdirSync(payload, { recursive: true });
  fs.writeFileSync(path.join(payload, "server.js"), SERVER);
  fs.writeFileSync(path.join(payload, "helper.js"), HELPER);
  fs.mkdirSync(path.join(payload, MODULES_DIR, "stemmer"), { recursive: true });
  fs.writeFileSync(path.join(payload, MODULES_DIR, "stemmer", "package.json"), '{"name":"stemmer","main":"index.js"}');
  fs.writeFileSync(path.join(payload, MODULES_DIR, "stemmer", "index.js"), "module.exports = 'stem';\n");
  fs.writeFileSync(path.join(payload, ALIASES_FILE), JSON.stringify({ [ALIAS]: "stemmer" }));
  fs.writeFileSync(path.join(payload, MARKER), JSON.stringify({ serverVersion: "1.0.0", builtAt: "2026-10-12T00:00:00.000Z" }));
  await writePayloadManifest(payload);
  const userData = path.join(dir, "user-data");
  const run = path.join(userData, "local-server");
  const local = new LocalServer(payload, userData, path.join(dir, "renderer"));
  return {
    dir,
    payload,
    userData,
    run,
    alias: path.join(run, "node_modules", ALIAS),
    local,
    cleanup: async () => {
      await local.stop().catch(() => undefined);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const read = (file) => fs.readFileSync(file, "utf8");

test("a start unpacks the payload and the world answers; stopped, it is asleep", async () => {
  const w = await world();
  try {
    await w.local.start();
    assert.equal(w.local.running, true);
    assert.match(w.local.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(read(path.join(w.run, "server.js")), SERVER);
    assert.ok(fs.lstatSync(w.alias).isSymbolicLink(), "the alias is a link in the run tree");
    assert.equal(fs.realpathSync.native(w.alias), fs.realpathSync.native(path.join(w.run, "node_modules", "stemmer")), "and reaches its package where the tree runs");
    assert.deepEqual(await w.local.verify(true), { unpacked: true, listed: 5, missing: [], changed: [], hashed: true });
    const facts = w.local.diagnostics();
    assert.equal(facts.payload.builtAt, facts.runTree.builtAt);
    assert.equal(facts.keyPresent, true, "the database key is minted at the first start");
    assert.deepEqual(facts.packs, []);
    await w.local.stop();
    assert.equal(w.local.running, false);
    assert.equal(w.local.status(false).state, "stopped");
  } finally {
    await w.cleanup();
  }
});

// The key is the only way into the world file. A data folder that holds a
// world and no key (a restore that copied odm.sqlite but missed db-key, a
// key file a crash left empty) must not be given a new key: the server
// cannot read the world with it, and the new file next to the world reads
// as if it were the one that belongs there.
test("a world whose key is missing or empty is not given a new key", async () => {
  for (const keyText of [null, "", "\n"]) {
    const w = await world();
    const data = path.join(w.userData, "data");
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, "odm.sqlite"), "an encrypted world");
    if (keyText !== null) fs.writeFileSync(path.join(data, "db-key"), keyText);
    try {
      await assert.rejects(w.local.start(), /db-key/);
      const after = fs.existsSync(path.join(data, "db-key")) ? read(path.join(data, "db-key")) : null;
      assert.equal(after, keyText, "the key file is left as it was");
      assert.equal(read(path.join(data, "odm.sqlite")), "an encrypted world");
      assert.match(w.local.status(false).error, /db-key/);
    } finally {
      await w.cleanup();
    }
  }
});

test("an empty world file left by a first start that stopped early is given a key", async () => {
  const w = await world();
  try {
    const data = path.join(w.userData, "data");
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, "odm.sqlite"), "");
    await w.local.start();
    assert.match(read(path.join(data, "db-key")), /^[0-9a-f]{64}$/);
  } finally {
    await w.cleanup();
  }
});

test("a first start mints a key that is whole on disk before the world starts", async () => {
  const w = await world();
  try {
    await w.local.start();
    const key = read(path.join(w.userData, "data", "db-key"));
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.deepEqual(
      fs.readdirSync(path.join(w.userData, "data")).filter((name) => name.startsWith("db-key")),
      ["db-key"],
      "no temporary file is left beside it",
    );
    await w.local.stop();
    await w.local.start();
    assert.equal(read(path.join(w.userData, "data", "db-key")), key, "a later start keeps the same key");
  } finally {
    await w.cleanup();
  }
});

// One of the project's releases hands its world the key it signs tunnel
// broker requests with, so the world's own calls (voice relay servers,
// assistant links) are told apart from a renamed copy's; a build from a
// clone has no key and adds nothing. The key is set the way the release
// workflow's stamp leaves it, on the compiled module.
test("the device world is started with the release's broker key, and with none in a build that has none", async () => {
  const buildKey = createRequire(import.meta.url)("../dist/shared/build-key.js");
  const key = `apps1.${"a1".repeat(32)}`;
  const kept = process.env.ODM_BROKER_KEY;
  delete process.env.ODM_BROKER_KEY;
  try {
    for (const stamped of ["", key]) {
      const w = await world();
      const envFile = path.join(w.dir, "env.json");
      process.env.ODM_TEST_ENV_FILE = envFile;
      buildKey.BROKER_BUILD_KEY = stamped;
      try {
        await w.local.start();
        const env = JSON.parse(read(envFile));
        assert.equal(env.ODM_BROKER_KEY, stamped || undefined);
      } finally {
        buildKey.BROKER_BUILD_KEY = "";
        delete process.env.ODM_TEST_ENV_FILE;
        await w.cleanup();
      }
    }
  } finally {
    if (kept !== undefined) process.env.ODM_BROKER_KEY = kept;
  }
});

// The server picks the GM's memory model from the language its admin chose
// (its src/lib/embeddings.ts); an EMBEDDING_MODEL in its environment would
// pin the model over that choice, so the app never adds one.
test("the device world starts with no embedding model of the app's own", async () => {
  const w = await world();
  const envFile = path.join(w.dir, "env.json");
  const kept = { model: process.env.EMBEDDING_MODEL, dtype: process.env.EMBEDDING_DTYPE };
  delete process.env.EMBEDDING_MODEL;
  delete process.env.EMBEDDING_DTYPE;
  process.env.ODM_TEST_ENV_FILE = envFile;
  try {
    await w.local.start();
    const env = JSON.parse(read(envFile));
    assert.equal(env.ODM_DEVICE_WORLD, "1", "the stand-in saw the world's own start environment");
    assert.equal("EMBEDDING_MODEL" in env, false);
    assert.equal("EMBEDDING_DTYPE" in env, false);
  } finally {
    delete process.env.ODM_TEST_ENV_FILE;
    if (kept.model !== undefined) process.env.EMBEDDING_MODEL = kept.model;
    if (kept.dtype !== undefined) process.env.EMBEDDING_DTYPE = kept.dtype;
    await w.cleanup();
  }
});

test("a tree that lost its server since is rebuilt once and the world starts after all, packs and all", async () => {
  const w = await world();
  try {
    await w.local.start();
    await w.local.stop();
    fs.rmSync(path.join(w.run, "server.js"));
    fs.mkdirSync(path.join(w.run, "data", "worlds"), { recursive: true });
    fs.writeFileSync(path.join(w.run, "data", "worlds", "hollow_marsh.json"), "{}");
    await w.local.start();
    assert.equal(w.local.running, true);
    assert.equal(read(path.join(w.run, "server.js")), SERVER, "the server file is back");
    assert.equal(read(path.join(w.run, "data", "worlds", "hollow_marsh.json")), "{}", "the installed pack rode across the rebuild");
    assert.deepEqual(w.local.diagnostics().packs, ["hollow_marsh"]);
    assert.equal(w.local.status(false).state, "running");
  } finally {
    await w.cleanup();
  }
});

test("a start that fails for another reason is reported as it is, the tree left alone", async () => {
  const w = await world();
  try {
    await w.local.start();
    await w.local.stop();
    fs.writeFileSync(path.join(w.run, "stray.txt"), "a rebuild would drop this");
    process.env.ODM_TEST_EXIT = "3";
    try {
      await assert.rejects(w.local.start(), /exited during startup/);
    } finally {
      delete process.env.ODM_TEST_EXIT;
    }
    assert.ok(fs.existsSync(path.join(w.run, "stray.txt")), "no rebuild happened");
    assert.equal(w.local.status(false).state, "error");
    assert.match(w.local.status(false).error, /exited during startup/);
  } finally {
    await w.cleanup();
  }
});

test("a repair puts a torn file back, keeps the player's folders, and wakes the world again only when it was awake", async () => {
  const w = await world();
  try {
    await w.local.start();
    fs.writeFileSync(path.join(w.run, "helper.js"), "");
    fs.mkdirSync(path.join(w.run, "public", "uploads"), { recursive: true });
    fs.writeFileSync(path.join(w.run, "public", "uploads", "face.png"), "face");
    const awake = await w.local.repair();
    assert.deepEqual(awake, {
      found: { unpacked: true, listed: 5, missing: [], changed: ["helper.js"], hashed: false },
      started: true,
    });
    assert.equal(w.local.running, true);
    assert.equal(read(path.join(w.run, "helper.js")), HELPER);
    assert.equal(read(path.join(w.run, "public", "uploads", "face.png")), "face");

    await w.local.stop();
    const asleep = await w.local.repair();
    assert.deepEqual(asleep, { found: { unpacked: true, listed: 5, missing: [], changed: [], hashed: false }, started: false });
    assert.equal(w.local.running, false);
    assert.equal(read(path.join(w.run, "public", "uploads", "face.png")), "face");
  } finally {
    await w.cleanup();
  }
});

test("a start asked for during a repair waits for the rebuilt tree", async () => {
  const w = await world();
  try {
    await w.local.start();
    const repairing = w.local.repair();
    const starting = w.local.start();
    await Promise.all([repairing, starting]);
    assert.equal(w.local.running, true);
    assert.equal(read(path.join(w.run, "server.js")), SERVER);
  } finally {
    await w.cleanup();
  }
});

// A world unpacked by 0.17.3 to 0.17.5 on Windows: its aliases were linked
// while the tree was still local-server.new, and a junction keeps the
// absolute path it was made with, so after the rename every alias named a
// folder that no longer existed and the server could not load its externals
// (server issue #280). The next start mends them before launching.
test("a world whose aliases were made in local-server.new starts after all", async () => {
  const w = await world();
  try {
    await w.local.start();
    await w.local.stop();
    try {
      fs.unlinkSync(w.alias);
    } catch {
      fs.rmdirSync(w.alias);
    }
    fs.symlinkSync(path.join(`${w.run}.new`, "node_modules", "stemmer"), w.alias, "junction");
    assert.ok(!fs.existsSync(path.join(w.alias, "index.js")), "the alias points at the folder the upgrade renamed away");
    await w.local.start();
    assert.equal(w.local.running, true);
    assert.equal(fs.realpathSync.native(w.alias), fs.realpathSync.native(path.join(w.run, "node_modules", "stemmer")));
    assert.equal(read(path.join(w.run, "server.js")), SERVER, "the tree was mended, not rebuilt");
  } finally {
    await w.cleanup();
  }
});
