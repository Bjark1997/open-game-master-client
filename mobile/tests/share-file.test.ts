import assert from "node:assert/strict";
import test from "node:test";
import {
  createFileSharer,
  SHARE_FOLDER,
  SHARE_MAX_AGE_MS,
  shareFileInput,
  shareFileName,
  staleShareEntries,
  type FileSharerDeps,
} from "../src/share-file";
import { MAX_DOWNLOAD_B64_CHARS } from "../src/download-relay";

// The Share dialog's file through the phone's share sheet (share-file.ts):
// recording fakes for the cache, the sheet and the notice channel.

const CACHE = "file:///data/user/0/com.opendungeonmaster.app/cache";
const NOW = 1_765_900_000_000;
const PNG_B64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");

function card(overrides: Record<string, unknown> = {}) {
  return { name: "Mira the Bold.png", mime: "image/png", base64: PNG_B64, text: "Our table #ogm", title: "Mira", ...overrides };
}

function harness(overrides: Partial<FileSharerDeps> = {}, listed: string[] = []) {
  const calls: string[] = [];
  const notices: string[] = [];
  let clock = NOW;
  const deps: FileSharerDeps = {
    async listCache(path) {
      calls.push(`list ${path}`);
      return listed;
    },
    async removeCache(path) {
      calls.push(`remove ${path}`);
    },
    async writeCache(path, base64) {
      calls.push(`write ${path} ${base64.length}`);
      return `${CACHE}/${path}`;
    },
    async share({ title, text, uri }) {
      calls.push(`share ${title} | ${text} | ${uri}`);
    },
    notify: (message) => notices.push(message),
    now: () => clock,
    ...overrides,
  };
  return { sharer: createFileSharer(deps), calls, notices, tick: (ms: number) => (clock += ms) };
}

test("shareFileName keeps one plain path segment with the extension the type calls for", () => {
  assert.equal(shareFileName("Mira the Bold.png", "image/png"), "Mira-the-Bold.png");
  assert.equal(shareFileName("../../etc/passwd", "image/png"), "passwd.png");
  assert.equal(shareFileName("..\\..\\win.ini", "application/pdf"), "win.pdf");
  assert.equal(shareFileName("sheet.exe", "application/pdf"), "sheet.pdf");
  assert.equal(shareFileName("card", "image/png"), "card.png");
  assert.equal(shareFileName("Café Noir.pdf", "application/pdf"), "Cafe-Noir.pdf");
  assert.equal(shareFileName("米拉.png", "image/png"), "share.png");
  assert.equal(shareFileName(".hidden", "image/png"), "hidden.png");
  assert.equal(shareFileName("", "image/png"), "share.png");
  assert.equal(shareFileName(42, "image/png"), "share.png");
  const long = shareFileName(`${"a".repeat(300)}.png`, "image/png");
  assert.equal(long.length, 80);
  assert.ok(long.endsWith(".png"));
});

test("shareFileInput takes a PNG or a PDF in base64 and nothing else", () => {
  assert.deepEqual(shareFileInput(card()), {
    name: "Mira-the-Bold.png",
    mime: "image/png",
    base64: PNG_B64,
    text: "Our table #ogm",
    title: "Mira",
  });
  assert.equal(shareFileInput(card({ mime: "application/pdf" }))?.name, "Mira-the-Bold.pdf");
  assert.equal(shareFileInput(card({ mime: "IMAGE/PNG; charset=binary" }))?.mime, "image/png");
  assert.equal(shareFileInput(card({ mime: "text/html" })), null);
  assert.equal(shareFileInput(card({ mime: "image/svg+xml" })), null);
  assert.equal(shareFileInput(card({ mime: undefined })), null);
  assert.equal(shareFileInput(card({ base64: "" })), null);
  assert.equal(shareFileInput(card({ base64: "not base64!" })), null);
  assert.equal(shareFileInput(card({ base64: "A".repeat(MAX_DOWNLOAD_B64_CHARS + 4) })), null);
  assert.equal(shareFileInput(null), null);
  assert.equal(shareFileInput("card.png"), null);
});

test("shareFileInput bounds the caption and the title", () => {
  const input = shareFileInput(card({ text: "x".repeat(10_000), title: `  Mira\n\tthe ${"b".repeat(500)}` }));
  assert.equal(input?.text.length, 4000);
  assert.ok(input?.title.startsWith("Mira the b"));
  assert.equal(input?.title.length, 200);
  assert.equal(shareFileInput(card({ text: 7, title: null }))?.text, "");
});

test("staleShareEntries keeps the newest few from the last day", () => {
  const hour = 60 * 60 * 1000;
  const names = [
    `${NOW - 5 * hour}-1`,
    `${NOW - hour}-2`,
    `${NOW - hour}-3`,
    `${NOW - 2 * hour}-4`,
    `${NOW - SHARE_MAX_AGE_MS - 1}-5`,
    "stray.png",
    "incoming.part",
  ];
  assert.deepEqual(staleShareEntries(names, NOW, 3), [
    `${NOW - SHARE_MAX_AGE_MS - 1}-5`,
    "stray.png",
    "incoming.part",
    `${NOW - 5 * hour}-1`,
  ]);
  assert.deepEqual(staleShareEntries([], NOW), []);
  assert.deepEqual(staleShareEntries([`${NOW}-1`], NOW, 0), [`${NOW}-1`]);
});

test("a share sweeps the cache, writes the file in its own folder and opens the sheet with the caption", async () => {
  const old = `${NOW - SHARE_MAX_AGE_MS - 1}-1`;
  const { sharer, calls, notices } = harness({}, [old]);
  assert.equal(await sharer.share(card()), true);
  assert.deepEqual(calls, [
    `list ${SHARE_FOLDER}`,
    `remove ${SHARE_FOLDER}/${old}`,
    `write ${SHARE_FOLDER}/${NOW}-1/Mira-the-Bold.png ${PNG_B64.length}`,
    `share Mira | Our table #ogm | ${CACHE}/${SHARE_FOLDER}/${NOW}-1/Mira-the-Bold.png`,
  ]);
  assert.deepEqual(notices, []);
});

test("backing out of the sheet is false and says nothing", async () => {
  const { sharer, notices } = harness({
    async share() {
      throw new Error("Share canceled");
    },
  });
  assert.equal(await sharer.share(card()), false);
  assert.deepEqual(notices, []);
});

test("a write or sheet failure is false and tells the player", async () => {
  const failedWrite = harness({
    async writeCache() {
      throw new Error("No space left on device");
    },
  });
  assert.equal(await failedWrite.sharer.share(card()), false);
  assert.deepEqual(failedWrite.notices, ["Could not share Mira-the-Bold.png. No space left on device"]);

  const busy = harness({
    async share() {
      throw new Error("Can't share while sharing is in progress");
    },
  });
  assert.equal(await busy.sharer.share(card()), false);
  assert.equal(busy.notices.length, 1);
});

test("a file the app will not take is refused before anything is written", async () => {
  const { sharer, calls, notices } = harness();
  assert.equal(await sharer.share(card({ mime: "text/html" })), false);
  assert.deepEqual(calls, []);
  assert.deepEqual(notices, ["That file cannot be shared from the app."]);
});

test("shares run one at a time, each in a folder of its own", async () => {
  let release: () => void = () => undefined;
  const order: string[] = [];
  const { sharer } = harness({
    async writeCache(path) {
      order.push(`write ${path}`);
      return `${CACHE}/${path}`;
    },
    share({ uri }) {
      order.push(`share ${uri.slice(CACHE.length + 1)}`);
      if (order.length === 2) return new Promise<void>((resolve) => (release = resolve));
      return Promise.resolve();
    },
  });
  const first = sharer.share(card());
  const second = sharer.share(card({ name: "sheet", mime: "application/pdf" }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(order, [`write ${SHARE_FOLDER}/${NOW}-1/Mira-the-Bold.png`, `share ${SHARE_FOLDER}/${NOW}-1/Mira-the-Bold.png`]);
  release();
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.deepEqual(order.slice(2), [`write ${SHARE_FOLDER}/${NOW}-2/sheet.pdf`, `share ${SHARE_FOLDER}/${NOW}-2/sheet.pdf`]);
});
