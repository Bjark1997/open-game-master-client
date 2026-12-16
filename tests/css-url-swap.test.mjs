import assert from "node:assert/strict";
import test from "node:test";
import { BLANK_IMAGE, createCssUrlSwap } from "../dist/shared/css-url-swap.js";

// A player's own theme (server docs/custom-themes.md) paints uploaded pictures
// through custom properties on <html>. They are behind the host's login, so the
// app fetches them; these follow what the property holds at each moment.
const FRAME = "--theme-art-frame";
const BLANK = `url("${BLANK_IMAGE}")`;

function element(value) {
  const values = new Map([[FRAME, value]]);
  const seen = [];
  return {
    seen,
    style: {
      getPropertyValue: (name) => values.get(name) ?? "",
      setProperty: (name, next) => {
        values.set(name, next);
        seen.push(next);
      },
    },
  };
}
const value = (node) => node.style.getPropertyValue(FRAME);

function host() {
  const asked = new Map();
  const held = [];
  const state = { connected: true };
  const swap = createCssUrlSwap({
    direct: (path) => (path.startsWith("/assets/") ? `game/public${path}` : null),
    fetched: (path) => (state.connected ? new Promise((resolve) => asked.set(path, resolve)) : null),
    hold: (_node, url) => held.push(url),
  });
  const answer = async (path, url) => {
    asked.get(path)(url);
    await Promise.resolve();
  };
  return { swap, asked, held, state, answer };
}

test("a protected picture shows nothing until it is there, and its path is never left to the app's own origin", async () => {
  const { swap, held, answer } = host();
  const node = element('url("/uploads/a.webp")');
  swap(node, FRAME);
  assert.equal(value(node), BLANK);
  // The observer hands our own write back.
  swap(node, FRAME);
  assert.equal(node.seen.length, 1);
  await answer("/uploads/a.webp", "blob:a");
  assert.equal(value(node), 'url("blob:a")');
  assert.deepEqual(held, ["blob:a"]);
});

test("a picture laid before any host is connected is fetched once one is", async () => {
  const { swap, asked, state, answer } = host();
  state.connected = false;
  const node = element('url("/uploads/a.webp")');
  swap(node, FRAME);
  swap(node, FRAME);
  assert.equal(value(node), BLANK);
  assert.equal(asked.size, 0);
  state.connected = true;
  swap(node, FRAME);
  await answer("/uploads/a.webp", "blob:a");
  assert.equal(value(node), 'url("blob:a")');
});

test("a picture that arrives after the page moved on is dropped", async () => {
  const { swap, held, answer } = host();
  const node = element('url("/uploads/a.webp")');
  swap(node, FRAME);
  node.style.setProperty(FRAME, 'url("/uploads/b.webp")');
  swap(node, FRAME);
  await answer("/uploads/a.webp", "blob:a");
  assert.equal(value(node), BLANK, "both were waiting, and the first one's picture was drawn for the second");
  await answer("/uploads/b.webp", "blob:b");
  assert.equal(value(node), 'url("blob:b")');
  assert.deepEqual(held, ["blob:b"]);
  node.style.setProperty(FRAME, "none");
  swap(node, FRAME);
  assert.equal(value(node), "none");
});

test("what the app carries is used at once beside a picture still on its way", async () => {
  const { swap, answer } = host();
  const node = element('url("/assets/grain.webp"), url("/uploads/a.webp"), url("/uploads/b.webp")');
  swap(node, FRAME);
  assert.equal(value(node), `url("game/public/assets/grain.webp"), ${BLANK}, ${BLANK}`);
  await answer("/uploads/b.webp", "blob:b");
  assert.equal(value(node), `url("game/public/assets/grain.webp"), ${BLANK}, url("blob:b")`);
  await answer("/uploads/a.webp", "blob:a");
  assert.equal(value(node), 'url("game/public/assets/grain.webp"), url("blob:a"), url("blob:b")');
});

test("a picture the host does not have stays blank", async () => {
  const { swap, answer } = host();
  const node = element('url("/uploads/gone.webp")');
  swap(node, FRAME);
  await answer("/uploads/gone.webp", "");
  assert.equal(value(node), BLANK);
});
