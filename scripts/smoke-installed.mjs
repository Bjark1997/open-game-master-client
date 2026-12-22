// Drives an installed copy of the app the way a player's machine runs it,
// for the release's install and upgrade check (.github/workflows/release.yml
// windows-install). The world is started through the installed app's own
// LocalServer (its app.asar, the Electron binary in Node mode, the payload
// it ships), so each version is checked with the code it shipped.
//
//   node scripts/smoke-installed.mjs install <Setup.exe> <dir> [program]
//       Installs (or upgrades) an NSIS build silently into <dir>, and waits
//       for [program] (by default either name below) to land there.
//   node scripts/smoke-installed.mjs exe <dir>
//       Prints the installed program's path, whichever name it has.
//   node scripts/smoke-installed.mjs world <app binary> seed|verify|start <work dir>
//       seed:   starts the world in <work dir>, notes its id and leaves a
//               mark in the run tree's data folder (where installed world
//               packs live).
//       verify: starts it again (after an upgrade) and checks the same
//               world came back, the mark survived the new payload, and
//               every module alias reaches its package (server issue 280).
//       start:  starts a world in an empty folder: a clean install.
//               It then makes a table and opens it (openTable below).
//   node scripts/smoke-installed.mjs store <second app binary>
//       The start phase again, run as the installed Microsoft Store package:
//       inside its container, from its install folder, with the world under
//       the AppData the container redirects; then the app itself, clicked
//       through a first evening to the new table's lobby
//       (smoke-first-table.mjs); then a friend joining by room code, both
//       ways round with the installed program beside it as the second
//       player (smoke-room-code.mjs); and the app opened from the Start
//       menu's entry (storeWorld below).
//   node scripts/smoke-installed.mjs launch <app binary>
//       Opens the app itself and checks it is still up 25 seconds later.
//   node scripts/smoke-installed.mjs entries
//       Checks Windows lists the app once, under the installer's upgrade key
//       (electron-builder.yml nsis.guid) at this package.json version: an
//       upgrade whose key changed installs a second copy beside the first.
//
// The world phases run inside the installed binary and must keep working
// with the LocalServer of the release before this one, which seed runs on.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const [mode, ...args] = process.argv.slice(2);
const MARKER = "ci-upgrade-marker.txt";
// The installed program, newest name first: releases from before the
// rename to Open Game Master install Open Dungeon Master.exe, and the
// upgrade check starts from one of them.
const PROGRAMS = ["Open Game Master.exe", "Open Dungeon Master.exe"];

function installedProgram(dir, names = PROGRAMS) {
  return names.map((name) => path.join(dir, name)).find((file) => fs.existsSync(file)) ?? null;
}

function fail(message) {
  console.error(`[smoke-installed] ${message}`);
  process.exit(1);
}

// Inside the installed binary a failed check throws, so the world's server
// is stopped on the way out instead of left running.
function refuse(message) {
  throw new Error(message);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function install(setup, dir, program) {
  if (!setup || !dir) fail("usage: install <Setup.exe> <dir> [program]");
  const result = spawnSync(path.resolve(setup), ["/S", `/D=${path.resolve(dir)}`], { stdio: "inherit" });
  if (result.status !== 0) fail(`${setup} exited with ${result.status ?? result.error?.message}`);
  const names = program ? [program] : PROGRAMS;
  for (let waited = 0; !installedProgram(dir, names); waited += 1000) {
    if (waited > 120_000) fail(`${names.join(" or ")} did not appear in ${dir} after the install`);
    await sleep(1000);
  }
  console.log(`installed ${setup} into ${dir}: ${path.basename(installedProgram(dir, names))}`);
}

// The uninstall entries in a `reg query <root> /s` listing, by key.
export function uninstallEntries(listing) {
  const entries = [];
  for (const line of listing.split(/\r?\n/)) {
    if (line.startsWith("HKEY_")) entries.push({ key: line.trim(), values: {} });
    const value = /^\s+(\S+)\s+REG_\w+\s*(.*)$/.exec(line);
    if (value && entries.length) entries[entries.length - 1].values[value[1]] = value[2].trim();
  }
  return entries;
}

function checkEntries() {
  const guid = /^\s*guid:\s*(\S+)/m.exec(fs.readFileSync("electron-builder.yml", "utf8"))?.[1];
  const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
  if (!guid) fail("electron-builder.yml names no nsis.guid");
  const roots = ["HKCU", "HKLM", "HKLM\\Software\\WOW6432Node"].map((root) =>
    root.includes("WOW6432Node") ? `${root}\\Microsoft\\Windows\\CurrentVersion\\Uninstall` : `${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`,
  );
  const ours = roots
    .flatMap((root) => uninstallEntries(spawnSync("reg", ["query", root, "/s"], { encoding: "utf8" }).stdout ?? ""))
    .filter((entry) => /^Open (Game|Dungeon) Master\b/.test(entry.values.DisplayName ?? ""));
  for (const entry of ours) console.log(`${entry.key}: ${entry.values.DisplayName} (${entry.values.DisplayVersion})`);
  if (ours.length !== 1) fail(`Windows lists the app ${ours.length} times; an upgrade must leave one`);
  if (!ours[0].key.toLowerCase().endsWith(guid.toLowerCase())) fail(`the install is under ${ours[0].key}, not the upgrade key ${guid}`);
  if (ours[0].values.DisplayVersion !== version) fail(`the listed version is ${ours[0].values.DisplayVersion}, not ${version}`);
}

function world(binary, phase, work) {
  if (!binary || !["seed", "verify", "start"].includes(phase) || !work) {
    fail("usage: world <app binary> seed|verify|start <work dir>");
  }
  const result = spawnSync(path.resolve(binary), [self, "--inside", phase, path.resolve(work)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "inherit",
    timeout: 10 * 60_000,
  });
  if (result.status !== 0) fail(`the ${phase} phase failed (${result.status ?? result.error?.message})`);
}

async function launch(binary) {
  if (!binary) fail("usage: launch <app binary>");
  const child = spawn(path.resolve(binary), [], { stdio: "ignore", env: { ...process.env, ELECTRON_ENABLE_LOGGING: "1" } });
  let exit = null;
  child.once("exit", (code, signal) => (exit = { code, signal }));
  await sleep(25_000);
  if (exit) fail(`the app exited within 25 seconds (${JSON.stringify(exit)})`);
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
  console.log("the app started and stayed up");
}

// Every alias the run tree lists must hold its package: a link left
// pointing into local-server.new, or at nothing, fails here. In the
// Microsoft Store package an alias is a copy of its package, never a link
// (src/main/run-tree.ts), and a link there fails too.
function checkAliases(runDir) {
  const file = path.join(runDir, "odm-module-aliases.json");
  if (!fs.existsSync(file)) return 0;
  const aliases = JSON.parse(fs.readFileSync(file, "utf8"));
  const store = /[\\/]WindowsApps[\\/]/i.test(process.execPath);
  let checked = 0;
  for (const [alias, real] of Object.entries(aliases)) {
    const link = path.join(runDir, "node_modules", alias);
    const target = path.join(runDir, "node_modules", real);
    if (!fs.existsSync(target)) continue;
    const manifest = (dir) => fs.readFileSync(path.join(dir, "package.json"), "utf8");
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) {
      if (store) refuse(`module alias ${alias} is a link in the Store package, where it must be a copy`);
      let reached = "";
      try {
        reached = fs.realpathSync.native(link);
      } catch (error) {
        refuse(`module alias ${alias} reaches nothing (${error.message})`);
      }
      if (reached !== fs.realpathSync.native(target)) refuse(`module alias ${alias} reaches ${reached}, not ${target}`);
    }
    if (!fs.existsSync(path.join(link, "package.json"))) refuse(`module alias ${alias} has no package.json`);
    if (manifest(link) !== manifest(target)) refuse(`module alias ${alias} is not ${real}`);
    checked += 1;
  }
  return checked;
}

// The last of the world server's own log, for a failure it explains better
// than the status it answered with.
function logTail(file, lines = 60) {
  try {
    return fs.readFileSync(file, "utf8").trimEnd().split(/\r?\n/).slice(-lines).join("\n");
  } catch {
    return "(no local-server.log)";
  }
}

// A table made and opened as a player's first evening does it: the world's
// owner, a campaign, and the snapshot its page loads first. The snapshot is
// the first call to load the modules the server imports rather than
// requires (the stemmer), which a world can start, sign its owner in and
// create a campaign without; the Microsoft Store's reviewers met "Could not
// load the campaign" there in 0.34.2 and no check had opened a table. The
// GM is a person: a clean install has no AI storyteller, and the server
// refuses an AI table without one.
async function openTable(local) {
  const origin = local.origin;
  const json = { "content-type": "application/json" };
  const answer = async (what, response) => {
    if (response.ok) return response.json();
    const body = (await response.text().catch(() => "")).slice(0, 400);
    console.error(logTail(local.logFile));
    return refuse(`${what} answered ${response.status}: ${body}`);
  };
  const account = { username: "smoke", password: randomBytes(18).toString("base64url") };
  await answer(
    "/api/auth/register",
    await fetch(`${origin}/api/auth/register`, { method: "POST", headers: json, body: JSON.stringify({ ...account, setupCode: local.setupCode }) }),
  );
  const { token } = await answer("/api/auth/token", await fetch(`${origin}/api/auth/token`, { method: "POST", headers: json, body: JSON.stringify(account) }));
  const signedIn = { ...json, authorization: `Bearer ${token}` };
  const created = await answer(
    "POST /api/campaigns",
    await fetch(`${origin}/api/campaigns`, {
      method: "POST",
      headers: signedIn,
      body: JSON.stringify({ title: "Smoke table", gameSettings: { dmMode: "human" } }),
    }),
  );
  const id = String(created.campaign?.id ?? "");
  if (!id) refuse("POST /api/campaigns gave no campaign id");
  const snapshot = await answer(`GET /api/campaigns/${id}`, await fetch(`${origin}/api/campaigns/${id}`, { headers: signedIn }));
  if (snapshot.campaign?.id !== id || !snapshot.me?.id) refuse(`the snapshot of ${id} names no campaign or no seat`);
  console.log(`a new table opens: campaign ${id}, its snapshot at event ${snapshot.latestSeq ?? 0}`);
}

async function inside(phase, work) {
  const resources =
    process.platform === "darwin"
      ? path.join(path.dirname(process.execPath), "..", "Resources")
      : path.join(path.dirname(process.execPath), "resources");
  const asar = path.join(resources, "app.asar");
  const require = createRequire(import.meta.url);
  const appVersion = require(path.join(asar, "package.json")).version;
  const { LocalServer } = require(path.join(asar, "dist", "main", "local-server.js"));
  const userData = path.join(work, "userData");
  const runDir = path.join(userData, "local-server");
  const notes = path.join(work, "seed.json");
  fs.mkdirSync(userData, { recursive: true });

  const local = new LocalServer(path.join(resources, "server"), userData, path.join(asar, "dist", "renderer"));
  try {
    await local.start();
    const origin = local.origin;
    const health = await fetch(`${origin}/api/health`);
    if (!health.ok) refuse(`/api/health answered ${health.status}`);
    const providers = await (await fetch(`${origin}/api/auth/providers`)).json();
    const instanceId = String(providers.instanceId ?? "");
    if (!instanceId) refuse("/api/auth/providers gave no instanceId");
    const aliases = checkAliases(runDir);
    // The embedding runtime (@huggingface/transformers) imports sharp when it
    // loads: a run tree whose sharp does not load in this app had no
    // embeddings and no built-in dictation (issue 1265). Asked of this build
    // only: the seed phase runs the previous release, and 0.34.0 to 0.34.2
    // are the releases that shipped without it.
    if (phase !== "seed") {
      try {
        createRequire(path.join(runDir, "server.js"))("sharp");
      } catch (error) {
        refuse(`sharp does not load from the run tree, so the embedding model cannot (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    // The payload the run tree was last built from (a dry run of the
    // release can carry the same version number as the last release, but
    // never the same build).
    const builtAt = String(JSON.parse(fs.readFileSync(path.join(runDir, "odm-payload.json"), "utf8")).builtAt ?? "");
    // The database module is one of the aliases, and a server that cannot
    // load it says one line and carries on with the engine that cannot
    // encrypt: the world looks well until the next alias is asked for (the
    // Store's "Could not load the campaign"). Asked of this build only, like
    // sharp above.
    if (phase !== "seed" && /SQLite engine cannot encrypt/.test(logTail(local.logFile, 200))) {
      refuse("the world's database module did not load: its server fell back to the engine that cannot encrypt");
    }
    console.log(`app ${appVersion}, server ${providers.version ?? "?"}, world ${instanceId}, ${aliases} module aliases hold their packages`);

    if (phase === "seed") {
      // The folder installed world packs go in; a fresh tree may not have it yet.
      fs.mkdirSync(path.join(runDir, "data"), { recursive: true });
      fs.writeFileSync(path.join(runDir, "data", MARKER), instanceId);
      fs.writeFileSync(notes, JSON.stringify({ appVersion, serverVersion: providers.version, builtAt, instanceId }, null, 2));
    } else if (phase === "verify") {
      const seeded = JSON.parse(fs.readFileSync(notes, "utf8"));
      if (seeded.builtAt === builtAt) refuse(`the upgrade did not bring a new server payload (built ${builtAt} both times)`);
      if (instanceId !== seeded.instanceId) refuse(`a different world came up: ${instanceId}, seeded ${seeded.instanceId}`);
      const marker = path.join(runDir, "data", MARKER);
      if (!fs.existsSync(marker) || fs.readFileSync(marker, "utf8") !== seeded.instanceId) {
        refuse("the mark left in the run tree's data folder did not survive the upgrade");
      }
      if (fs.existsSync(`${runDir}.new`)) refuse("local-server.new was left behind");
      console.log(`upgraded ${seeded.appVersion} -> ${appVersion}: the same world, its data folder kept`);
    } else {
      await openTable(local);
    }
  } finally {
    await local.stop().catch(() => undefined);
  }
}

// The identity and the application id the Store package is built with
// (electron-builder.yml appx).
function storeNames() {
  // A Windows checkout may hold the file with CRLF line ends.
  const config = fs.readFileSync("electron-builder.yml", "utf8").replace(/\r\n/g, "\n");
  const appx = /^appx:\n((?:[ \t]+.*\n)+)/m.exec(config)?.[1] ?? "";
  const value = (key) => new RegExp(`^\\s+${key}:\\s*(\\S+)`, "m").exec(appx)?.[1];
  const names = { identity: value("identityName"), application: value("applicationId") };
  if (!names.identity || !names.application) fail("electron-builder.yml names no appx identityName or applicationId");
  return names;
}

function powershell(command) {
  const result = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8" });
  if (result.status !== 0) fail(`powershell failed (${result.status ?? result.error?.message}): ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

// Runs a batch script inside the installed package: a process started any
// other way is outside its container and sees the plain disk. The command
// gives back no output and no exit code, so the script writes its own.
function runInPackage(family, application, script, lines) {
  fs.writeFileSync(script, ["@echo off", ...lines, ""].join("\r\n"));
  powershell(`Invoke-CommandInDesktopPackage -PackageFamilyName '${family}' -AppId '${application}' -Command 'cmd.exe' -Args '/c "${script}"' -PreventBreakaway`);
}

// Every symbolic link and junction under `root`, by path.
function linksUnder(root) {
  const found = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) found.push(full);
      else if (entry.isDirectory()) walk(full);
    }
  };
  walk(root);
  return found;
}

// A clean install's world, started and its first table opened by the
// installed Store package itself. What the package changes is where the
// world lives: Windows runs it in a container that redirects everything
// written under AppData to the package's own folder, and the program sits
// in the read-only WindowsApps. So the start phase runs through
// Invoke-CommandInDesktopPackage (a process started any other way is
// outside the container and sees the plain disk), with its work folder
// under AppData, and the check then finds that folder where the container
// keeps it: proof the run was the package's. The command gives back no
// output and no exit code, so a small batch file writes both to the
// runner's temp folder, which the container leaves alone (the redirection
// goes before the echo: "echo 0> file" would redirect handle 0 and write
// nothing).
async function storeWorld(second) {
  if (!second || !fs.existsSync(second)) fail("usage: store <second app binary> (the installed program, the second player of the room code check)");
  second = path.resolve(second);
  const { identity, application } = storeNames();
  const found = powershell(`$p = Get-AppxPackage -Name '${identity}'; if ($p) { $p.PackageFamilyName + '|' + $p.InstallLocation }`);
  if (!found) fail(`the Store package ${identity} is not installed`);
  const [family, location] = found.split("|");
  const binary = installedProgram(path.join(location, "app"), [PROGRAMS[0]]);
  if (!binary) fail(`${PROGRAMS[0]} is not in ${location}\\app`);
  const name = `odm-store-smoke-${process.pid}`;
  const work = path.join(process.env.APPDATA ?? fail("APPDATA is not set"), name);
  const redirected = path.join(process.env.LOCALAPPDATA ?? "", "Packages", family, "LocalCache", "Roaming", name);
  const temp = process.env.RUNNER_TEMP || process.env.TEMP || fail("no temp folder");
  const [script, output, done] = ["cmd", "log", "exit"].map((ext) => path.join(temp, `${name}.${ext}`));
  console.log(`running the start phase as ${family}, from ${location}`);
  runInPackage(family, application, script, ["set ELECTRON_RUN_AS_NODE=1", `"${binary}" "${self}" --inside start "${work}" > "${output}" 2>&1`, `> "${done}" echo %ERRORLEVEL%`]);
  const finished = () => fs.existsSync(done) && fs.readFileSync(done, "utf8").trim() !== "";
  for (let waited = 0; !finished(); waited += 1000) {
    if (waited > 10 * 60_000) {
      console.log(fs.existsSync(output) ? fs.readFileSync(output, "utf8") : "(no output)");
      fail("the start phase did not finish inside the package in ten minutes");
    }
    await sleep(1000);
  }
  console.log(fs.readFileSync(output, "utf8").trimEnd());
  const status = fs.readFileSync(done, "utf8").trim();
  if (status !== "0") fail(`the start phase failed inside the package (${status})`);
  if (!fs.existsSync(path.join(redirected, "userData", "local-server"))) {
    fail(`the world is not under ${redirected}: the phase did not run inside the package's container`);
  }
  console.log(`the world ran from the package's own AppData (${redirected})`);

  // The app itself, on a profile that has never played, clicked through the
  // steps the Store's reviewers take to a new table's lobby
  // (smoke-first-table.mjs). The start phase above asks the world's server
  // for a table and was answered one in 0.35.0, which the reviewers then
  // could not open: only the window runs the path a player's clicks take.
  // It is started inside the package with a DevTools port, and its own words
  // and the world server's log are printed whichever way it goes.
  const port = 9300 + (process.pid % 500);
  const evidence = path.join(temp, "odm-store-evidence");
  const profile = path.join(path.dirname(redirected), "open-dungeon-master-client");
  const appProcesses = `Get-Process | Where-Object { $_.Path -like '${location}\\*' }`;
  const check = (script, ...rest) =>
    spawnSync(process.execPath, [path.join(path.dirname(self), script), ...rest.map(String), evidence], { stdio: "inherit", timeout: 25 * 60_000 });
  const tail = (file, lines = 40) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trimEnd().split(/\r?\n/).slice(-lines).join("\n") : "(none)");
  let starts = 0;
  // The Store app, started inside its package; its output goes to a file.
  const startPackaged = () => {
    starts += 1;
    const [appScript, appOutput] = ["app.cmd", "app.log"].map((ext) => path.join(temp, `${name}-${starts}-${ext}`));
    runInPackage(family, application, appScript, ["set ELECTRON_ENABLE_LOGGING=1", `"${binary}" --remote-debugging-port=${port} > "${appOutput}" 2>&1`]);
    return appOutput;
  };
  // Its tunnel helper runs from the package's AppData, not its install
  // folder, and would outlive it.
  const stopPackaged = () =>
    powershell(`@(${appProcesses}) + @(Get-Process cloudflared -ErrorAction SilentlyContinue) | Stop-Process -Force -ErrorAction SilentlyContinue; exit 0`);
  // The installed program beside it, each time on a profile of its own.
  const outside = [];
  const startOutside = (who, debugPort) => {
    const dir = path.join(temp, `${name}-${who}`);
    const output = fs.openSync(path.join(temp, `${name}-${who}.log`), "a");
    const child = spawn(second, [`--user-data-dir=${dir}`, `--remote-debugging-port=${debugPort}`], { stdio: ["ignore", output, output] });
    outside.push(child);
    return dir;
  };
  const stopOutside = () => {
    for (const child of outside.splice(0)) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  };

  let appOutput = startPackaged();
  const clicked = check("smoke-first-table.mjs", port);
  console.log(`--- the app's own output\n${tail(appOutput)}`);
  console.log(`--- the world server's log (${profile})\n${logTail(path.join(profile, "local-server.log"), 80)}`);
  if (clicked.status !== 0) {
    stopPackaged();
    fail(`a first table did not open in the Store app's window (${clicked.status ?? clicked.error?.message})`);
  }
  // Local AI is kept where programs from outside the package can see it
  // (src/main/store-paths.ts): Python, pip, ComfyUI and llama-server run
  // outside its container, and were handed a folder only the package could
  // see, so a Store copy's ComfyUI install stopped at "Installing PyTorch".
  // This check runs outside the package too, so it finds the folder the app
  // named only if they can.
  const keptAt = /\[store\] local AI is kept at (.+)/.exec(fs.existsSync(appOutput) ? fs.readFileSync(appOutput, "utf8") : "")?.[1]?.trim();
  const packageFolder = path.join(process.env.LOCALAPPDATA ?? "", "Packages", family);
  if (!keptAt) {
    stopPackaged();
    fail("the Store app did not say where it keeps local AI: it still hands programs outside the package a folder they cannot see");
  }
  if (!keptAt.toLowerCase().startsWith(packageFolder.toLowerCase() + "\\") || !fs.existsSync(keptAt)) {
    stopPackaged();
    fail(`the Store app keeps local AI at ${keptAt}, which a program outside the package cannot find under ${packageFolder}`);
  }
  console.log(`the Store app keeps local AI where programs outside the package find it (${keptAt})`);

  // A friend joins that table by its room code: the Store app, still at its
  // lobby, shares its world from the Room code card, and the installed
  // program is the second player who types the code (smoke-room-code.mjs).
  // 0.35.0 came back from the Store's reviewers with "the Room Code does
  // not function as expected": no check had ever shared a world from the
  // window or typed a code into a second app.
  startOutside("guest", port + 1);
  const hosted = check("smoke-room-code.mjs", port, port + 1);
  console.log(`--- the Store app's tunnel log\n${tail(path.join(profile, "tunnel.log"))}`);
  stopOutside();
  stopPackaged();
  if (hosted.status !== 0) fail(`a friend could not join the Store app's table by its room code (${hosted.status ?? hosted.error?.message})`);

  // And the other way round, which is the reviewers' second machine: the
  // installed program hosts a first table of its own, and the Store app,
  // opened again, is the friend who types its code.
  await sleep(3000);
  appOutput = startPackaged();
  const hostProfile = startOutside("host", port + 2);
  const seated = check("smoke-first-table.mjs", port + 2);
  const joined = seated.status === 0 ? check("smoke-room-code.mjs", port + 2, port) : seated;
  console.log(`--- the Store app's own output\n${tail(appOutput)}`);
  console.log(`--- the hosting program's tunnel log\n${tail(path.join(hostProfile, "tunnel.log"))}`);
  stopOutside();
  stopPackaged();
  if (joined.status !== 0) fail(`the Store app could not join a friend's table by its room code (${joined.status ?? joined.error?.message})`);

  // Nothing the app left in the package's AppData may be a link: twice a
  // junction there is what kept a campaign from opening (src/main/run-tree.ts).
  const links = linksUnder(profile);
  if (links.length) fail(`the Store app left ${links.length} link${links.length === 1 ? "" : "s"} in its AppData, where none may be: ${links.slice(0, 8).join(", ")}`);
  console.log(`the Store app's AppData holds no link (${profile})`);
  await sleep(3000);

  // And the app itself, opened the way the Start menu opens it.
  powershell(`Start-Process 'shell:AppsFolder\\${family}!${application}'`);
  await sleep(25_000);
  const running = `Get-Process | Where-Object { $_.Path -like '${location}\\*' }`;
  const up = powershell(`@(${running}).Count`);
  powershell(`${running} | Stop-Process -Force`);
  if (!(Number(up) > 0)) fail("the Store app was not running 25 seconds after it was opened");
  console.log(`the Store app opened and stayed up (${up} processes)`);
}

if (mode === "--inside") {
  await inside(args[0], args[1]).catch((error) => fail(error instanceof Error ? error.message : String(error)));
}
else if (mode === "install") await install(args[0], args[1], args[2]);
else if (mode === "exe") {
  const program = args[0] ? installedProgram(args[0]) : null;
  if (!program) fail(`no installed program in ${args[0] ?? "(no dir given)"}`);
  console.log(program);
}
else if (mode === "world") world(args[0], args[1], args[2]);
else if (mode === "store") await storeWorld(args[0]);
else if (mode === "launch") await launch(args[0]);
else if (mode === "entries") checkEntries();
else fail("usage: install | exe | world | store | launch | entries (see the top of this file)");
