import assert from "node:assert/strict";
import test from "node:test";
import { packageCopyOf, packageFamily, sharedWithOutside, shownOutside } from "../dist/main/store-paths.js";

const PACKAGE = "C:\\Users\\Ada\\AppData\\Local\\Packages\\lebbi.OpenGameMaster_8wekyb3d8bbwe";
const ROAMING = "C:\\Users\\Ada\\AppData\\Roaming";

function run(overrides = {}) {
  const present = new Set(overrides.present ?? [PACKAGE]);
  return {
    execPath: "C:\\Program Files\\WindowsApps\\lebbi.OpenGameMaster_0.39.0.0_x64__8wekyb3d8bbwe\\app\\Open Game Master.exe",
    platform: "win32",
    windowsStore: true,
    env: { APPDATA: ROAMING, LOCALAPPDATA: "C:\\Users\\Ada\\AppData\\Local" },
    exists: (file) => present.has(file),
    ...overrides,
  };
}

test("the package family is read off the Store install folder, with or without a resource id", () => {
  assert.equal(
    packageFamily("C:\\Program Files\\WindowsApps\\lebbi.OpenGameMaster_0.39.0.0_x64__8wekyb3d8bbwe\\app\\Open Game Master.exe"),
    "lebbi.OpenGameMaster_8wekyb3d8bbwe",
  );
  assert.equal(packageFamily("D:\\WindowsApps\\lebbi.OpenGameMaster_0.39.0.0_x64_neutral_8wekyb3d8bbwe\\app\\x.exe"), "lebbi.OpenGameMaster_8wekyb3d8bbwe");
  assert.equal(packageFamily("C:\\Program Files\\Open Game Master\\Open Game Master.exe"), null);
  assert.equal(packageFamily("C:\\Program Files\\WindowsApps\\oddly_named\\app\\x.exe"), null);
});

test("in the Store package, a folder under the roaming AppData is named where the package really keeps it", () => {
  const dir = `${ROAMING}\\open-dungeon-master-client\\local-ai`;
  const real = `${PACKAGE}\\LocalCache\\Roaming\\open-dungeon-master-client\\local-ai`;
  assert.equal(packageCopyOf(dir, run()), real);
  // Windows names are not case sensitive.
  assert.equal(packageCopyOf(dir.toLowerCase(), run()), `${PACKAGE}\\LocalCache\\Roaming\\open-dungeon-master-client\\local-ai`);
  assert.equal(sharedWithOutside(dir, run()), real);
  // Known as the package by its folder alone (the release's Node-mode checks).
  assert.equal(sharedWithOutside(dir, run({ windowsStore: false })), real);
});

test("nothing moves outside the package, off the AppData, or when the package's folder is not there", () => {
  const dir = `${ROAMING}\\open-dungeon-master-client\\local-ai`;
  assert.equal(sharedWithOutside(dir, run({ execPath: "C:\\Program Files\\Open Game Master\\Open Game Master.exe", windowsStore: false })), dir);
  assert.equal(sharedWithOutside(dir, run({ platform: "linux", windowsStore: false, execPath: "/opt/Open Game Master/open-game-master" })), dir);
  assert.equal(sharedWithOutside("D:\\Games\\local-ai", run()), "D:\\Games\\local-ai");
  assert.equal(sharedWithOutside(ROAMING, run()), ROAMING);
  assert.equal(sharedWithOutside(dir, run({ present: [] })), dir);
  assert.equal(sharedWithOutside(dir, run({ env: { APPDATA: ROAMING } })), dir);
});

test("Explorer is shown the package's copy when it holds the file, and the real AppData's when that does", () => {
  const log = `${ROAMING}\\open-dungeon-master-client\\local-server.log`;
  const copy = `${PACKAGE}\\LocalCache\\Roaming\\open-dungeon-master-client\\local-server.log`;
  assert.equal(shownOutside(log, run({ present: [PACKAGE, copy] })), copy);
  // Made in the real AppData by the installer's copy before the Store's ran.
  assert.equal(shownOutside(log, run()), log);
  assert.equal(shownOutside(log, run({ execPath: "C:\\Program Files\\Open Game Master\\Open Game Master.exe", windowsStore: false })), log);
});
