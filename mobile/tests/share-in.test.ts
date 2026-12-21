import assert from "node:assert/strict";
import { test } from "node:test";
import { base64Bytes, createShareIn, parseBatch, type ShareInPlugin } from "../src/share-in-core";
import { BELL_CHANNEL, bellNotificationNumber, createBellNotification, installBellNotices } from "../src/bell-notices";

// Recordings shared to the app (share-in-core.ts) and the bell's system
// notification (bell-notices.ts), with the plugins stood in for.

const READY = {
  id: "batch-1",
  state: "ready",
  tooMany: false,
  files: [
    { index: 0, name: "Voice 012.m4a", mime: "audio/mp4", size: 1234, lastModified: 1766180490000, stored: "file-0" },
    { index: 1, name: "", size: 3 },
    "junk",
  ],
};

test("a share from the plugin is checked before the shell sees it", () => {
  assert.deepEqual(parseBatch(READY), {
    id: "batch-1",
    state: "ready",
    tooMany: false,
    files: [{ index: 0, name: "Voice 012.m4a", mime: "audio/mp4", size: 1234, lastModified: 1766180490000 }],
  });
  assert.equal(parseBatch({ ...READY, state: "odd" }), null);
  assert.equal(parseBatch({ state: "ready", files: [] }), null);
  assert.equal(parseBatch(null), null);
  assert.equal(parseBatch({ id: "b", state: "failed", error: "No room.", files: [] })?.error, "No room.");
});

test("pieces come over the bridge as base64 and leave as bytes", async () => {
  assert.deepEqual([...base64Bytes(btoa("\x00\x01\xfe\xff"))], [0, 1, 254, 255]);
  const calls: unknown[] = [];
  let listener: ((event: { batch: unknown }) => void) | null = null;
  const plugin: ShareInPlugin = {
    pending: async () => ({ batch: READY }),
    read: async (options) => {
      calls.push(options);
      return { data: btoa("abc") };
    },
    release: async (options) => void calls.push(["release", options.batch]),
    addListener: async (_event, next) => {
      listener = next;
      return { remove: async () => undefined };
    },
  };
  const heard: string[] = [];
  const shareIn = createShareIn(plugin, (batch) => heard.push(`${batch.id}:${batch.state}`));
  assert.equal((await shareIn.pending())?.files.length, 1);
  assert.deepEqual([...(await shareIn.read("batch-1", 0, 10, 3))], [97, 98, 99]);
  assert.deepEqual(calls[0], { batch: "batch-1", index: 0, offset: 10, length: 3 });
  await shareIn.release("batch-1");
  assert.deepEqual(calls[1], ["release", "batch-1"]);
  await Promise.resolve();
  listener!({ batch: { ...READY, state: "copying" } });
  listener!({ batch: "nonsense" });
  assert.deepEqual(heard, ["batch-1:copying"]);
});

test("a plugin that fails reads as no share, never a crash", async () => {
  const plugin = {
    pending: async () => {
      throw new Error("gone");
    },
    addListener: async () => ({ remove: async () => undefined }),
  } as unknown as ShareInPlugin;
  assert.equal(await createShareIn(plugin, () => undefined).pending(), null);
});

function notifications(display = "granted") {
  const scheduled: Array<{ id: number; title: string; body: string; channelId: string }> = [];
  const channels: Array<{ id: string }> = [];
  return {
    scheduled,
    channels,
    port: {
      checkPermissions: async () => ({ display }),
      requestPermissions: async () => ({ display: "granted" }),
      createChannel: async (channel: { id: string }) => void channels.push(channel),
      schedule: async (options: { notifications: unknown[] }) => void scheduled.push(...(options.notifications as typeof scheduled)),
      cancel: async () => undefined,
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the bell's news reaches the phone once per item, on a channel of its own", async () => {
  const rig = notifications();
  const Bell = createBellNotification({ notifications: rig.port });
  await settle();
  assert.equal(Bell.permission, "granted");
  new Bell("Open Game Master", { body: "Recap ready: Session 4 of The Sunken Archive", tag: "n-1" });
  new Bell("Open Game Master", { body: "Recap ready: Session 4 of The Sunken Archive", tag: "n-1" });
  new Bell("Open Game Master", { body: "Session 5 moved to Friday", tag: "n-2" });
  await settle();
  assert.deepEqual(rig.scheduled.map((entry) => entry.body), ["Recap ready: Session 4 of The Sunken Archive", "Session 5 moved to Friday"]);
  assert.ok(rig.scheduled.every((entry) => entry.channelId === BELL_CHANNEL));
  assert.equal(rig.channels.length, 1);
  assert.equal(rig.scheduled[0].id, bellNotificationNumber("n-1"));
  assert.ok(bellNotificationNumber("n-1") > 2_000_100_000 && bellNotificationNumber("n-1") <= 2_147_483_647, "apart from the offers' numbers, within Android's");
});

test("nothing is posted, or asked, without the phone's grant; asking goes through the plugin", async () => {
  const rig = notifications("prompt");
  const Bell = createBellNotification({ notifications: rig.port });
  await settle();
  assert.equal(Bell.permission, "default");
  new Bell("Open Game Master", { body: "Recap ready", tag: "n-3" });
  await settle();
  assert.equal(rig.scheduled.length, 0);
  assert.equal(await Bell.requestPermission(), "granted");
});

test("the stand-in is laid only where the page has no Notification of its own", () => {
  const rig = notifications();
  const bare: { Notification?: unknown } = {};
  assert.equal(installBellNotices(bare, { notifications: rig.port }), true);
  assert.equal(typeof bare.Notification, "function");
  const own = { Notification: class {} };
  assert.equal(installBellNotices(own, { notifications: rig.port }), false);
});
