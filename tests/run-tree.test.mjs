// The desktop payload is packaged in one shape (scripts/
// stage-desktop-payload.mjs) and run from another; this checks the way
// back: module folders renamed, aliases linked, the shell's art restored.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  ALIASES_FILE,
  MODULES_DIR,
  each,
  linkModuleAliases,
  materializeRunTree,
  restoreLocalAssets,
  restoreModuleDirs,
  runsFromStorePackage,
} from "../dist/main/run-tree.js";

function stage(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
}

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "odm-run-tree-"));
}

// The link at an alias path, or a missing one, taken off without touching
// the package it names (Windows wants rmdir for a directory junction on some
// Node builds, unlink on others).
function dropLink(link) {
  try {
    fs.unlinkSync(link);
  } catch (error) {
    if (error.code === "ENOENT") return;
    fs.rmdirSync(link);
  }
}

// The way the device world does it (payload-store.ts): unpacked beside the
// live tree as run.new, renamed into place, and only then linked.
test("a staged payload becomes a runnable server tree in user data", async () => {
  const dir = scratch();
  const payload = path.join(dir, "payload");
  const renderer = path.join(dir, "renderer");
  const run = path.join(dir, "run");
  stage(payload, {
    "server.js": "require('next')",
    "odm-payload.json": "{}",
    [`${MODULES_DIR}/next/package.json`]: "{}",
    [`${MODULES_DIR}/next/${MODULES_DIR}/@img/sharp/index.js`]: "x",
    [`${MODULES_DIR}/mediasoup/package.json`]: "{}",
    [ALIASES_FILE]: JSON.stringify({ "mediasoup-f2b066850faeed90": "mediasoup", "gone-0123456789abcdef": "gone" }),
    "public/icon-512.png": "png",
  });
  stage(renderer, {
    "game/public/manifest.json": JSON.stringify({
      "/assets/tiles/floor/": ["grass.webp"],
      "/assets/icons/spell/": ["fireball.webp"],
      "/assets/ui/door/": ["horror.webp"],
      "/fx/": ["loop.webp", "missing.webp"],
    }),
    "game/public/assets/tiles/floor/grass.webp": "grass",
    "game/icons/spell/fireball.webp": "icon",
    "game/ui-art/door/horror.webp": "door",
    "game/public/fx/loop.webp": "fx",
  });
  try {
    await materializeRunTree(payload, `${run}.new`, renderer);
    fs.renameSync(`${run}.new`, run);
    linkModuleAliases(run);
    assert.ok(fs.existsSync(path.join(run, "node_modules/next/package.json")));
    assert.ok(fs.existsSync(path.join(run, "node_modules/next/node_modules/@img/sharp/index.js")));
    assert.ok(!fs.existsSync(path.join(run, MODULES_DIR)));
    const alias = path.join(run, "node_modules/mediasoup-f2b066850faeed90");
    assert.ok(fs.lstatSync(alias).isSymbolicLink());
    assert.ok(fs.existsSync(path.join(alias, "package.json")), "the alias reaches its package where the tree runs");
    assert.equal(fs.realpathSync.native(alias), fs.realpathSync.native(path.join(run, "node_modules/mediasoup")));
    assert.ok(!fs.existsSync(path.join(run, "node_modules/gone-0123456789abcdef")));
    assert.equal(fs.readFileSync(path.join(run, "public/assets/tiles/floor/grass.webp"), "utf8"), "grass");
    assert.equal(fs.readFileSync(path.join(run, "public/assets/icons/spell/fireball.webp"), "utf8"), "icon");
    assert.equal(fs.readFileSync(path.join(run, "public/assets/ui/door/horror.webp"), "utf8"), "door");
    assert.equal(fs.readFileSync(path.join(run, "public/fx/loop.webp"), "utf8"), "fx");
    assert.ok(!fs.existsSync(path.join(run, "public/fx/missing.webp")));
    assert.equal(fs.readFileSync(path.join(run, "public/icon-512.png"), "utf8"), "png");
    // The marker arrives last, whole.
    assert.equal(fs.readFileSync(path.join(run, "odm-payload.json"), "utf8"), "{}");
    assert.ok(!fs.existsSync(path.join(run, "odm-payload.json.part")));
    // The staged payload itself is untouched.
    assert.ok(fs.existsSync(path.join(payload, `${MODULES_DIR}/next/package.json`)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a payload in the plain layout (a dev checkout's vendor/server) passes through unchanged", async () => {
  const dir = scratch();
  const payload = path.join(dir, "payload");
  const run = path.join(dir, "run");
  stage(payload, { "server.js": "x", "node_modules/next/package.json": "{}", "public/fx/loop.webp": "fx" });
  try {
    await materializeRunTree(payload, run, path.join(dir, "no-renderer"));
    assert.ok(fs.existsSync(path.join(run, "node_modules/next/package.json")));
    assert.equal(fs.readFileSync(path.join(run, "public/fx/loop.webp"), "utf8"), "fx");
    assert.equal(restoreModuleDirs(run), 0);
    assert.equal(linkModuleAliases(run), 0);
    assert.equal(await restoreLocalAssets(run, path.join(dir, "no-renderer")), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("linking an alias twice is harmless", () => {
  const dir = scratch();
  stage(dir, {
    "node_modules/mediasoup/package.json": "{}",
    [ALIASES_FILE]: JSON.stringify({ "mediasoup-f2b066850faeed90": "mediasoup" }),
  });
  try {
    assert.equal(linkModuleAliases(dir), 1);
    assert.equal(linkModuleAliases(dir), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// What 0.17.3 to 0.17.5 left on Windows (server issue #280): the alias was
// linked while the tree was still local-server.new, and a junction keeps
// the absolute path it was made with, so the rename into place left every
// alias pointing at a folder that no longer exists. An absolute link stands
// in for the junction here so the same thing happens on every platform.
test("an alias made before the tree was renamed into place is replaced", () => {
  const dir = scratch();
  const fresh = path.join(dir, "live.new");
  const live = path.join(dir, "live");
  stage(fresh, {
    "node_modules/mediasoup/package.json": "{}",
    [ALIASES_FILE]: JSON.stringify({ "mediasoup-f2b066850faeed90": "mediasoup" }),
  });
  try {
    fs.symlinkSync(path.join(fresh, "node_modules/mediasoup"), path.join(fresh, "node_modules/mediasoup-f2b066850faeed90"), "junction");
    fs.renameSync(fresh, live);
    const alias = path.join(live, "node_modules/mediasoup-f2b066850faeed90");
    assert.ok(fs.lstatSync(alias).isSymbolicLink());
    assert.ok(!fs.existsSync(path.join(alias, "package.json")), "the moved tree's alias points at the old place");
    assert.equal(linkModuleAliases(live), 1);
    assert.ok(fs.existsSync(path.join(alias, "package.json")), "the alias reaches its package again");
    assert.equal(fs.realpathSync.native(alias), fs.realpathSync.native(path.join(live, "node_modules/mediasoup")));
    assert.equal(linkModuleAliases(live), 0, "a mended alias is left alone");
    assert.ok(fs.existsSync(path.join(live, "node_modules/mediasoup/package.json")), "the package itself was never touched");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The Microsoft Store package's container (the Store's review of 0.34.2):
// the tree is seen at one path and kept at another, and a link naming the
// path it is seen at reaches nothing. A folder reached through a link
// stands in for the two paths, and the link maker for Windows: whatever
// names the seen path is made to dangle.
function container(dir) {
  const kept = path.join(dir, "kept");
  const seen = path.join(dir, "seen");
  fs.mkdirSync(kept);
  fs.symlinkSync(kept, seen, "junction");
  const made = [];
  const makeLink = (target, link) => {
    const named = path.resolve(path.dirname(link), target);
    made.push(named);
    fs.symlinkSync(named.startsWith(seen + path.sep) ? `${named}.unreachable` : named, link, "junction");
  };
  return { kept, seen, made, makeLink };
}

test("an alias whose link cannot name the path the tree is seen at becomes a copy of its package", () => {
  const dir = scratch();
  try {
    const { kept, seen, made, makeLink } = container(dir);
    stage(kept, {
      "node_modules/mediasoup/package.json": '{"name":"mediasoup"}',
      "node_modules/mediasoup/lib/worker/index.js": "worker",
      [ALIASES_FILE]: JSON.stringify({ "mediasoup-f2b066850faeed90": "mediasoup" }),
    });
    assert.equal(linkModuleAliases(seen, { makeLink }), 1);
    const alias = path.join(seen, "node_modules/mediasoup-f2b066850faeed90");
    assert.deepEqual(made, [path.join(seen, "node_modules/mediasoup")], "the link is tried once, by the path the tree is seen at");
    assert.ok(!fs.lstatSync(alias).isSymbolicLink(), "no link is left at the alias");
    assert.equal(JSON.parse(fs.readFileSync(path.join(alias, "package.json"), "utf8")).name, "mediasoup");
    assert.equal(fs.readFileSync(path.join(alias, "lib/worker/index.js"), "utf8"), "worker");
    assert.equal(linkModuleAliases(seen, { makeLink }), 0, "and is left alone at the next start");
    assert.equal(made.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an alias no link can be made for at all is copied too", () => {
  const dir = scratch();
  stage(dir, {
    "node_modules/mediasoup/package.json": '{"name":"mediasoup"}',
    [ALIASES_FILE]: JSON.stringify({ "mediasoup-f2b066850faeed90": "mediasoup" }),
  });
  try {
    const refused = () => {
      throw new Error("no links here");
    };
    assert.equal(linkModuleAliases(dir, { makeLink: refused }), 1);
    const alias = path.join(dir, "node_modules/mediasoup-f2b066850faeed90");
    assert.ok(!fs.lstatSync(alias).isSymbolicLink());
    assert.equal(JSON.parse(fs.readFileSync(path.join(alias, "package.json"), "utf8")).name, "mediasoup");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The Microsoft Store package (the Store's reviews of 0.34.2 and 0.35.0):
// no alias is a link there, whatever a link would reach.
test("asked for copies, every alias is a copy of its package: a link already there is replaced, and nothing links", () => {
  const dir = scratch();
  stage(dir, {
    "node_modules/mediasoup/package.json": '{"name":"mediasoup"}',
    "node_modules/mediasoup/node/lib/index.js": "lib",
    "node_modules/@huggingface/transformers/package.json": '{"name":"@huggingface/transformers"}',
    "node_modules/stemmer/package.json": '{"name":"stemmer"}',
    // What a copy stopped half way leaves beside the name.
    "node_modules/stemmer-0123456789abcdef.copying/half.js": "half",
    [ALIASES_FILE]: JSON.stringify({
      "mediasoup-f2b066850faeed90": "mediasoup",
      "@huggingface/transformers-31f28a0eb9b916d1": "@huggingface/transformers",
      "stemmer-0123456789abcdef": "stemmer",
      "gone-0123456789abcdef": "gone",
    }),
  });
  try {
    const linked = path.join(dir, "node_modules/mediasoup-f2b066850faeed90");
    // A link that reaches its package, as 0.35.0 left them.
    fs.symlinkSync(path.join(dir, "node_modules/mediasoup"), linked, "junction");
    const noLinks = () => assert.fail("a link was made where copies were asked for");
    assert.equal(linkModuleAliases(dir, { copy: true, makeLink: noLinks }), 3);
    for (const [alias, name] of [
      ["mediasoup-f2b066850faeed90", "mediasoup"],
      ["@huggingface/transformers-31f28a0eb9b916d1", "@huggingface/transformers"],
      ["stemmer-0123456789abcdef", "stemmer"],
    ]) {
      const at = path.join(dir, "node_modules", alias);
      assert.ok(!fs.lstatSync(at).isSymbolicLink(), `${alias} is a folder of its own`);
      assert.equal(JSON.parse(fs.readFileSync(path.join(at, "package.json"), "utf8")).name, name);
      assert.ok(!fs.existsSync(`${at}.copying`), "nothing half copied is left beside it");
    }
    assert.equal(fs.readFileSync(path.join(linked, "node/lib/index.js"), "utf8"), "lib");
    assert.ok(!fs.existsSync(path.join(dir, "node_modules/stemmer-0123456789abcdef/half.js")), "the half copy was not taken for the package");
    assert.ok(!fs.existsSync(path.join(dir, "node_modules/gone-0123456789abcdef")));
    assert.ok(fs.existsSync(path.join(dir, "node_modules/mediasoup/node/lib/index.js")), "the package itself was never touched");
    assert.equal(linkModuleAliases(dir, { copy: true, makeLink: noLinks }), 0, "copies already made are left alone");
    assert.equal(linkModuleAliases(dir), 0, "and a start that would link leaves them alone too");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a package that cannot be copied stops the start instead of leaving the world without the module", () => {
  const dir = scratch();
  stage(dir, {
    "node_modules/mediasoup/package.json": "{}",
    [ALIASES_FILE]: JSON.stringify({ "mediasoup-f2b066850faeed90": "mediasoup" }),
  });
  try {
    // A file where the half copy goes: nothing can be copied over it.
    const alias = path.join(dir, "node_modules/mediasoup-f2b066850faeed90");
    fs.mkdirSync(`${alias}.copying`);
    fs.writeFileSync(path.join(`${alias}.copying`, "package.json"), "x");
    fs.chmodSync(path.join(dir, "node_modules"), 0o555);
    const blocked = process.platform !== "win32" && process.getuid?.() !== 0;
    try {
      if (blocked) assert.throws(() => linkModuleAliases(dir, { copy: true }), /could not be put in place/);
    } finally {
      fs.chmodSync(path.join(dir, "node_modules"), 0o755);
    }
    if (blocked) assert.throws(() => fs.lstatSync(alias), { code: "ENOENT" }, "no part of a package is left at the alias");
    assert.ok(fs.existsSync(path.join(dir, "node_modules/mediasoup/package.json")), "the package itself was never touched");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the Store package is known by where it is installed, in the app and in the binary run as Node", () => {
  const exe = "C:\\Program Files\\WindowsApps\\lebbi.OpenGameMaster_0.35.0.0_x64__bmaq5bgdfpmha\\app\\Open Game Master.exe";
  assert.equal(runsFromStorePackage(exe, "win32", false), true, "by its folder, when Electron's own flag is not set (Node mode)");
  assert.equal(runsFromStorePackage("D:\\WindowsApps\\pkg\\app\\app.exe", "win32", false), true, "on another drive");
  assert.equal(runsFromStorePackage("C:\\Users\\a\\AppData\\Local\\Programs\\Open Game Master\\Open Game Master.exe", "win32", false), false, "the installer's copy");
  assert.equal(runsFromStorePackage("C:\\anywhere\\app.exe", "win32", true), true, "by Electron's flag");
  assert.equal(runsFromStorePackage("/opt/WindowsApps/open-game-master", "linux", false), false);
});

test("an alias that reaches the wrong package is replaced; a plain folder at an alias name is left alone", () => {
  const dir = scratch();
  stage(dir, {
    "node_modules/mediasoup/package.json": '{"name":"mediasoup"}',
    "node_modules/other/package.json": '{"name":"other"}',
    "node_modules/plain-0123456789abcdef/package.json": '{"name":"plain"}',
    [ALIASES_FILE]: JSON.stringify({ "mediasoup-f2b066850faeed90": "mediasoup", "plain-0123456789abcdef": "mediasoup" }),
  });
  try {
    const alias = path.join(dir, "node_modules/mediasoup-f2b066850faeed90");
    fs.symlinkSync("other", alias, "junction");
    assert.equal(linkModuleAliases(dir), 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(alias, "package.json"), "utf8")).name, "mediasoup");
    assert.ok(fs.existsSync(path.join(dir, "node_modules/other/package.json")), "the wrong target was never touched");
    const plain = path.join(dir, "node_modules/plain-0123456789abcdef");
    assert.ok(!fs.lstatSync(plain).isSymbolicLink());
    assert.equal(JSON.parse(fs.readFileSync(path.join(plain, "package.json"), "utf8")).name, "plain");
    assert.equal(linkModuleAliases(dir), 0);
    dropLink(alias);
    assert.equal(linkModuleAliases(dir), 1, "a missing alias is made");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the copy keeps what a tree is made of: empty folders, links, and which files may be run", async () => {
  const dir = scratch();
  const payload = path.join(dir, "payload");
  const run = path.join(dir, "run");
  const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`lib/${i % 7}/${i}.js`, `file ${i}`]));
  stage(payload, { ...many, "bin/tool": "#!/bin/sh", "node_modules/real/index.js": "real" });
  fs.mkdirSync(path.join(payload, "empty"));
  fs.chmodSync(path.join(payload, "empty"), 0o700);
  fs.chmodSync(path.join(payload, "bin/tool"), 0o755);
  try {
    if (process.platform !== "win32") fs.symlinkSync("real", path.join(payload, "node_modules/alias"));
    await materializeRunTree(payload, run, path.join(dir, "no-renderer"));
    for (const [rel, text] of Object.entries(many)) assert.equal(fs.readFileSync(path.join(run, rel), "utf8"), text);
    assert.ok(fs.statSync(path.join(run, "empty")).isDirectory());
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(path.join(run, "empty")).mode & 0o777, 0o700);
      assert.equal(fs.statSync(path.join(run, "bin/tool")).mode & 0o111, 0o111);
      assert.ok(fs.lstatSync(path.join(run, "node_modules/alias")).isSymbolicLink());
      assert.equal(fs.readFileSync(path.join(run, "node_modules/alias/index.js"), "utf8"), "real");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a file that will not copy ends the work, once the ones under way are done", async () => {
  const started = [];
  let done = 0;
  await assert.rejects(
    each(Array.from({ length: 50 }, (_, i) => i), 4, async (item) => {
      started.push(item);
      await new Promise((resolve) => setTimeout(resolve, item === 1 ? 1 : 15));
      if (item === 1) throw new Error("disk full");
      done += 1;
    }),
    /disk full/,
  );
  assert.deepEqual(started, [0, 1, 2, 3], "nothing new was started");
  assert.equal(done, 3, "and nothing was still running");
});
