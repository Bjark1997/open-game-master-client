// A player's first evening, clicked through the running app's own window:
// Start playing, a name, no story AI, the sound step, New campaign, a title,
// Continue twice, Create campaign, and the lobby that must open. These are
// the steps the Microsoft Store's reviewers take, and twice they ended on
// "Could not load the campaign" (0.34.2, 0.35.0) while every check that
// asked the world's server directly passed: only the window, started the way
// a player starts it, runs the whole path.
//
//   node scripts/smoke-first-table.mjs <devtools port> [evidence dir]
//
// The app must have been started with --remote-debugging-port=<port> on a
// profile that has never played (scripts/smoke-installed.mjs does both for
// an installed build). It is left at the new table's lobby, where
// smoke-room-code.mjs takes over. On a failure the evidence dir gets a
// screenshot, the page's words and what the world's server answers for the
// new table.
import fs from "node:fs";
import path from "node:path";
import { openWindow } from "./smoke-window.mjs";

const [port, evidence] = process.argv.slice(2);
if (!/^\d+$/.test(port ?? "")) {
  console.error("usage: smoke-first-table.mjs <devtools port> [evidence dir]");
  process.exit(1);
}

const page = await openWindow(port);

// What the world's server says for the table just made, asked from the page
// as the page asks it: the status and the start of the body, which the
// screen's one sentence leaves out.
const ASK_SERVER = `(async () => {
  const list = await fetch("/api/campaigns");
  const listed = await list.text();
  let id = "";
  try { id = String(JSON.parse(listed).campaigns?.[0]?.id ?? ""); } catch {}
  if (!id) return "GET /api/campaigns answered " + list.status + ": " + listed.slice(0, 600);
  const snapshot = await fetch("/api/campaigns/" + id);
  return "GET /api/campaigns/" + id + " answered " + snapshot.status + " from " + snapshot.url + ": " + (await snapshot.text()).slice(0, 1200);
})()`;

const COULD_NOT = /Could not load the campaign[^.]*\.( Answered by \S+)?/;

try {
  await page.see(/Begin your world/i, "the home of a fresh install", 120_000);
  await page.click("End the tour", { optional: true });
  await page.click("Start playing");
  // The first start unpacks the world's server, the slow part on Windows.
  await page.see(/Name your adventurer/i, "the world's first start", 300_000, /did not open|could not start/i);
  await page.type("Your name", "Reviewer");
  await page.click("Start playing");
  await page.see(/Story AI for this/i, "the profile and the storyteller step", 120_000, /did not open/i);
  // The storyteller doors carry the server wizard's names since 0.38.1 (#195).
  await page.click("A person at the table");
  await page.see(/Voices and music/i, "the sound step");
  await page.click("Continue");
  await page.see(/Every campaign starts with an empty table/i, "the home after setup", 120_000);
  await page.click("New campaign");
  await page.see(/What is this campaign\?/i, "the new campaign screen", 120_000);
  await page.type("Title", "First table");
  await page.step("Continue", /STEP 2 \/ 3/i, "the wizard's second step");
  await page.step("Continue", /STEP 3 \/ 3/i, "the wizard's last step");
  await page.click("Create campaign");
  await page.see(/Waiting in the lobby/i, "the new table", 120_000, COULD_NOT);
  console.log("the first table opens in the app's own window: its lobby is on screen");
  console.log(`  ${await page.run(ASK_SERVER).catch((error) => error.message)}`.slice(0, 200));
} catch (error) {
  console.error(`[smoke-first-table] ${error instanceof Error ? error.message : String(error)}`);
  console.error(`  on the page: ${(await page.words().catch(() => "(unreadable)")).slice(0, 900)}`);
  console.error(`  ${await page.run(ASK_SERVER).catch((asked) => `the server could not be asked: ${asked.message}`)}`);
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot(path.join(evidence, "first-table.png")).catch(() => undefined);
    fs.writeFileSync(path.join(evidence, "first-table.txt"), await page.words().catch(() => ""));
  }
  process.exitCode = 1;
} finally {
  page.close();
}
// The socket's close is not waited for: nothing else is left to do.
process.exit(process.exitCode ?? 0);
