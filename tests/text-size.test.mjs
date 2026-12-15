// Text size (the server's Settings > Appearance) sets the root font size, and
// only rem lengths follow it. The build turns pixel font sizes into rem in
// the shell's own sheets and in the game sheet (build-renderer.mjs
// fontsToRem), so the home, servers, Settings and every game screen grow with
// it. A pixel font size left in a built sheet stays small at 150%.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const dist = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "dist", "renderer");
const PIXEL_FONT = /(?:^|[;{\s])(?:font-size|line-height)\s*:\s*-?[\d.]+px/g;

test("no built sheet keeps a font size or line height in pixels", () => {
  for (const name of ["style.css", "controls.css", "home.css", path.join("game", "game.css")]) {
    const css = fs.readFileSync(path.join(dist, name), "utf8");
    const left = css.match(PIXEL_FONT) ?? [];
    assert.deepEqual(left.slice(0, 5), [], `${name} keeps ${left.length} pixel font sizes`);
  }
});

test("the shell's body text is in rem too (a shorthand the build does not turn)", () => {
  const css = fs.readFileSync(path.join(dist, "style.css"), "utf8");
  assert.doesNotMatch(css, /\bfont:\s*[\d.]+px/);
});
