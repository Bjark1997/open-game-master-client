import assert from "node:assert/strict";
import test from "node:test";
import {
  batchProblem,
  emptyWords,
  offersSessionUpload,
  onlyChoice,
  orderChoices,
  probeAnswer,
  shareBroughtIn,
  shareCandidates,
  shareExplainer,
  shareHeading,
  shareKey,
  sharedSessionPath,
  sharedSources,
  sizeWords,
  troubleWords,
  unreadableFile,
} from "../dist/shared/share-in-logic.js";

// "Share to Open Game Master" (src/shared/share-in-logic.ts): which
// campaigns are asked about, what each answer means, which comes first, and
// the files read a piece at a time for the table's Add a session dialog.

function campaign(id, extra = {}) {
  return { id, title: id, status: "active", playerCount: 3, maxPlayers: 5, playingAs: null, coverUrl: null, placeholderUrl: null, updatedAt: "", role: "player", dmMode: "human", ...extra };
}

test("the campaigns asked about: running ones, never a human-run one where this seat is a player", () => {
  const host = {
    campaigns: [
      campaign("mine", { dmSeat: true }),
      campaign("theirs", { dmSeat: false }),
      campaign("unknown-seat"),
      campaign("ai-run", { dmMode: "ai", dmSeat: false }),
      campaign("lobby", { status: "lobby", dmSeat: true }),
      campaign("over", { status: "ended", dmSeat: true }),
    ],
  };
  assert.deepEqual(shareCandidates(host).map((entry) => entry.id), ["mine", "unknown-seat", "ai-run"]);
});

test("what a campaign's session-uploads answer means", () => {
  assert.equal(probeAnswer(200), "yes");
  assert.equal(probeAnswer(401), "signIn");
  assert.equal(probeAnswer(403), "notYours");
  assert.equal(probeAnswer(404), "notYours");
  assert.equal(probeAnswer(500), "unreachable");
  assert.equal(probeAnswer(null), "unreachable");
});

test("a host takes recordings only when it says so", () => {
  assert.equal(offersSessionUpload({ features: { sessionUpload: true } }), true);
  assert.equal(offersSessionUpload({ features: { sessions: true } }), false);
  assert.equal(offersSessionUpload({}), false);
  assert.equal(offersSessionUpload(null), false);
});

const choice = (hostId, campaignId, extra = {}) => ({ hostId, hostName: hostId, campaignId, title: campaignId, coverUrl: null, placeholderUrl: null, canTranscribe: true, last: false, ...extra });

test("the campaign used last time comes first and is marked", () => {
  const ordered = orderChoices([choice("a", "one"), choice("b", "two"), choice("a", "three")], shareKey("b", "two"));
  assert.deepEqual(ordered.map((entry) => entry.campaignId), ["two", "one", "three"]);
  assert.deepEqual(ordered.map((entry) => entry.last), [true, false, false]);
  assert.deepEqual(orderChoices([choice("a", "one")], "").map((entry) => entry.last), [false]);
});

test("exactly one campaign that can hear it opens without asking", () => {
  assert.equal(onlyChoice({ choices: [choice("a", "one")], troubles: [], noneYours: false })?.campaignId, "one");
  assert.equal(onlyChoice({ choices: [choice("a", "one"), choice("a", "two")], troubles: [], noneYours: false }), null);
  assert.equal(onlyChoice({ choices: [choice("a", "one", { canTranscribe: false })], troubles: [], noneYours: false }), null);
});

test("the table opens with the dialog asked for, at an address the shell accepts", () => {
  assert.equal(sharedSessionPath("c-1"), "/campaigns/c-1?addSession=shared");
});

test("plain words for what was shared and for every dead end", () => {
  const one = { files: [{ name: "Voice 012.m4a" }] };
  assert.equal(shareHeading(one), "Bring this recording into a campaign");
  assert.equal(shareHeading({ files: [{ name: "craig.zip" }] }), "Bring these tracks into a campaign");
  assert.equal(shareHeading({ files: [{ name: "a.flac" }, { name: "b.flac" }] }), "Bring these 2 recordings into a campaign");
  assert.match(shareExplainer({ files: [{ name: "a.flac" }, { name: "b.flac" }] }), /one person's track/);
  assert.match(troubleWords({ hostId: "h", hostName: "Kitchen", trouble: "tooOld" }), /Kitchen runs an older Open Game Master/);
  assert.match(troubleWords({ hostId: "h", hostName: "Kitchen", trouble: "signIn" }), /^Sign in to Kitchen/);
  assert.match(emptyWords({ choices: [], troubles: [], noneYours: true }, 2), /GM adds its sessions/);
  assert.match(emptyWords({ choices: [], troubles: [], noneYours: false }, 0), /Add the server/);
  assert.equal(batchProblem({ id: "b", state: "failed", error: "The phone is out of space.", tooMany: false, files: [] }), "The phone is out of space.");
  assert.match(batchProblem({ id: "b", state: "ready", tooMany: false, files: [] }), /Nothing came/);
  assert.equal(unreadableFile({ files: [{ name: "a.m4a" }, { name: "memo.amr" }] }), "memo.amr");
  assert.equal(unreadableFile({ files: [{ name: "a.M4A" }, { name: "tracks.zip" }] }), "");
  assert.equal(sizeWords(84 * 1024 * 1024), "84 MB");
  assert.equal(sizeWords(134_661), "132 KB");
  assert.equal(sizeWords(3 * 1024 ** 3), "3.0 GB");
});

test("a shared file is read in pieces the bridge carries, and only within the file", async () => {
  const bytes = new Uint8Array(5 * 1024 * 1024 + 17).map((_, index) => index % 251);
  const asked = [];
  const read = async (batchId, index, offset, length) => {
    asked.push([batchId, index, offset, length]);
    return bytes.slice(offset, offset + length);
  };
  const [source] = sharedSources({ id: "b1", state: "ready", tooMany: false, files: [{ index: 0, name: "Voice.m4a", mime: "audio/mp4", size: bytes.length, lastModified: 7 }] }, read);
  assert.equal(source.name, "Voice.m4a");
  assert.equal(source.size, bytes.length);
  assert.equal(source.lastModified, 7);
  const piece = new Uint8Array(await (await source.slice(1000, bytes.length + 500)).arrayBuffer());
  assert.deepEqual(piece, bytes.slice(1000));
  assert.ok(asked.every(([, , , length]) => length <= 2 * 1024 * 1024), "each trip is at most 2 MB");
  assert.equal(asked[0][2], 1000);
  const short = sharedSources({ id: "b1", state: "ready", tooMany: false, files: [{ index: 0, name: "Cut.m4a", mime: "", size: 100, lastModified: 0 }] }, async () => new Uint8Array(0));
  await assert.rejects(() => short[0].slice(0, 100), /ended sooner/);
});

// Nothing tells the shell an upload finished, and the app's copy of a share
// outlives the run, so a share already brought in was offered again at every
// start (and sent again, with one campaign). The table reading every file to
// its end is the sign that it is in.
test("a share is known to be in once every file was read to its end, and only then", async () => {
  const batch = {
    id: "b7",
    state: "ready",
    tooMany: false,
    files: [
      { index: 0, name: "1-mara.mp3", mime: "audio/mpeg", size: 10, lastModified: 0 },
      { index: 1, name: "2-tom.mp3", mime: "audio/mpeg", size: 6, lastModified: 0 },
    ],
  };
  let told = 0;
  const sources = sharedSources(batch, async (_batch, _index, _offset, length) => new Uint8Array(length), () => (told += 1));
  await sources[0].slice(0, 10);
  assert.equal(told, 0, "one track read whole is not the share");
  await sources[1].slice(0, 4);
  assert.equal(told, 0, "a track cut off before its end is not in");
  await sources[1].slice(4, 6);
  assert.equal(told, 1);
  await sources[1].slice(0, 6);
  assert.equal(told, 1, "told once, however often a piece is read again");
  assert.equal(shareBroughtIn("b7", "b7"), true);
  assert.equal(shareBroughtIn("b8", "b7"), false, "a newer share is offered");
  assert.equal(shareBroughtIn("b7", ""), false, "a share never read whole is offered again, to carry on");
});
