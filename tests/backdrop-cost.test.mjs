import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

// The shell lays the app's own backdrop: the drifting dust and the contours
// (the server's layout lays them for the website, and the apps do not draw
// that layout). Both cost a frame of the whole window each time they move,
// so the lines the server holds for its copy (its test-page-idle-cost suite)
// are held here for the shell's.
const repo = path.resolve(import.meta.dirname, "..");
const style = fs.readFileSync(path.join(repo, "src", "renderer", "style.css"), "utf8");
const topo = fs.readFileSync(path.join(repo, "src", "renderer", "topo.ts"), "utf8");

// Every rule whose selector names the dust layer, as [selector, body].
function dustRules() {
  const rules = [];
  for (const match of style.matchAll(/([^{}]*\.ambient-dust[^{}]*)\{([^{}]*)\}/g)) {
    rules.push([match[1].replace(/\/\*[\s\S]*?\*\//g, "").trim(), match[2]]);
  }
  return rules;
}

test("the dust layer wears no filter, blend mode or mask", () => {
  const rules = dustRules();
  assert.ok(rules.length >= 5, "the dust layer's rules are in style.css");
  for (const [selector, body] of rules) {
    assert.ok(
      !/(^|[;\s])(filter|backdrop-filter|mix-blend-mode|background-blend-mode|mask|mask-image|-webkit-mask-image)\s*:/.test(body),
      `${selector}: the tile ships crushed to its bright cores, so the layer is moved by transform and nothing is worked out per frame`,
    );
  }
});

test("the dust rests behind a screen that covers the window, and is grey under Noir", () => {
  assert.match(style, /html\[data-backdrop="covered"\] \.ambient-dust \{ display: none; \}/);
  assert.match(style, /html\[data-appearance="noir"\] \.ambient-dust::before \{ background-image: url\("\.\/game\/ui-art\/dust-motes-grey\.webp"\); \}/);
});

test("the contours are redrawn at most ten times a second, with no objects made per cell, and stand still under Lighter motion", () => {
  const frame = Number(/const FRAME_MS = (\d+);/.exec(topo)?.[1]);
  assert.ok(frame >= 100, `redrawn every ${frame} ms`);
  assert.ok(!/segments\.push|const top: Point/.test(topo), "no point objects or segment lists per cell");
  assert.match(topo, /dataset\.effects === "low"/);
  assert.match(topo, /attributeFilter: \["data-reduced-motion", "data-effects"\]/);
});
