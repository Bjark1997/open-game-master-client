import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// The host's theme picker and Text size stand on the app's own Settings, where
// no world is open. The picker gained one link to the workshops (server
// 0.48.0), a link asks for the router, and there was none: the panel failed
// whole, with "The theme choices did not load" where Text size should be.
async function navigationShim(dir) {
  const outfile = path.join(dir, "next-navigation.mjs");
  await build({
    entryPoints: [path.join(repo, "src", "renderer", "game", "shims", "next-navigation.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    alias: { "preact/compat": path.join(repo, "node_modules", "preact", "compat") },
    outfile,
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

test("a host component finds a router with no world open, and after one is left", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-shell-panels-"));
  try {
    const { useRouter, setNavigation, clearNavigation } = await navigationShim(dir);
    assert.doesNotThrow(() => useRouter().push("/workshop"));

    const pushed = [];
    const world = { push: (url) => pushed.push(url) };
    setNavigation(world, {});
    useRouter().push("/characters");
    assert.deepEqual(pushed, ["/characters"], "an open world takes its own links");

    clearNavigation({});
    useRouter().push("/friends");
    assert.deepEqual(pushed, ["/characters", "/friends"], "another world's leaving is not this one's");

    clearNavigation(world);
    useRouter().push("/workshop");
    assert.deepEqual(pushed, ["/characters", "/friends"], "a world that was left moves no more");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Text size is one variable on <html> (app.ts, and the server's theme-mode.ts).
// The server's sheet gave it a value of its own in its html rule, which the
// apps lay on the game root below <html>: in a world the cards and the board's
// buttons kept the default size whatever the reader chose.
test("the game sheet leaves the reader's Text size alone", () => {
  const sheet = fs.readFileSync(path.join(repo, "dist", "renderer", "game", "game.css"), "utf8");
  assert.match(sheet, /var\(--ui-scale,1\)/, "the sheet reads the size");
  assert.doesNotMatch(sheet, /[{;]--ui-scale:/, "the sheet sets the size");
});
