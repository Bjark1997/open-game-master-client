import fs from "node:fs";
import path from "node:path";
import { localFolder, type LocalAssetManifest } from "../shared/local-assets";
import { MARKER, PayloadStore } from "./payload-store";

// The desktop payload is staged (scripts/stage-desktop-payload.mjs) in a
// shape electron-builder will package whole, and this puts it back into the
// shape the server runs from. Two things differ between the two:
//
//  - Every node_modules directory is packaged under MODULES_DIR instead:
//    electron-builder silently drops a node_modules folder anywhere inside
//    extraResources, and the server cannot boot without its own.
//  - The hashed-id aliases Turbopack requires external packages under
//    (mediasoup-f2b066850faeed90 and the like) travel as a list in
//    ALIASES_FILE rather than as links, and become junction-style symlinks
//    (linkModuleAliases), which need no privilege on Windows either.
//
// And the art the shell already carries beside its game bundle
// (dist/renderer/game, listed in its manifest) is left out of the payload
// and copied back into the server's public tree, so it ships once.
//
// Where the aliases are made matters. On Windows a junction holds the
// absolute path of its target, worked out when the link is made, so a link
// made while the tree was still being unpacked at local-server.new named a
// folder that stopped existing the moment payload-store.ts renamed the tree
// into place: every external the server loads lazily then failed with
// ERR_MODULE_NOT_FOUND ("Could not load the campaign", server issue #280,
// 0.17.3 to 0.17.5). So materializeRunTree does not link; the device world
// (local-server.ts) links in the tree's final place, before every start,
// and linkModuleAliases replaces an alias that no longer reaches its
// package.
//
// And in the Microsoft Store package nothing is linked at all. It runs in a
// container that keeps everything the app writes under AppData in the
// package's own folder (AppData\Local\Packages\<family>\LocalCache) while
// the app goes on seeing it at the AppData path, and links do not live well
// there. A junction naming the path the app sees reached nothing (the
// Store's review of 0.34.2: the database module fell back to the engine that
// cannot encrypt and no campaign opened). 0.35.0 named where the package is
// on the disk instead, which reached its package on every Windows we could
// run it on, and the Store's reviewers still met "Could not load the
// campaign": the one module that page's request loads and no earlier one
// does (the stemmer) is an alias. So in the Store package an alias is a copy
// of its package, loaded as every other package in the tree is (the four
// are about 25 MB together), and anywhere else a link that does not reach
// its package gives way to a copy too (placeAlias).

export const MODULES_DIR = "modules";
export const ALIASES_FILE = "odm-module-aliases.json";

export type ModuleAliases = Record<string, string>;

// How many files are copied at once. The payload is some fourteen thousand
// small files, and one at a time the wait is for each in turn, not the disk.
const COPIES = 32;

// Runs `work` over `items` a few at a time. When one fails no more are
// started, and those under way are waited for before the failure is told, so
// nothing is still writing to a folder the caller then clears.
export async function each<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      try {
        await work(items[next++]!);
      } catch (error) {
        next = items.length;
        throw error;
      }
    }
  };
  const ended = await Promise.allSettled(Array.from({ length: Math.min(width, items.length) }, worker));
  for (const end of ended) if (end.status === "rejected") throw end.reason;
}

// Copies a folder, all but the file `skip`. Every folder is made first, the
// files are then copied COPIES at a time, and the folders take their
// permissions last, since one may be read-only where the app is installed. A link (a dev payload may hold one;
// the staged one never does) goes the way fs.cp takes it.
async function copyTree(from: string, to: string, skip: string): Promise<void> {
  const files: Array<{ source: string; target: string; link: boolean }> = [];
  const folders: Array<{ dir: string; into: string }> = [];
  const walk = async (dir: string, into: string): Promise<void> => {
    await fs.promises.mkdir(into, { recursive: true });
    folders.push({ dir, into });
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const source = path.join(dir, entry.name);
      const target = path.join(into, entry.name);
      if (entry.isDirectory()) await walk(source, target);
      else if (source !== skip) files.push({ source, target, link: entry.isSymbolicLink() });
    }
  };
  await walk(from, to);
  await each(files, COPIES, ({ source, target, link }) =>
    link ? fs.promises.cp(source, target, { recursive: true }) : fs.promises.copyFile(source, target),
  );
  await each(folders, COPIES, async ({ dir, into }) => fs.promises.chmod(into, (await fs.promises.stat(dir)).mode));
}

// Copies `payloadDir` into `runDir` and restores it into a runnable server
// tree, short of the alias links, which the caller makes once the tree is
// where it will run (see above). `rendererDir` is where the shell's own
// bundle lives (dist/renderer, inside app.asar when packaged); when it has
// no manifest the payload is taken as complete. Asynchronous, so the copy
// (the server, its modules and the art) never holds Electron's main process;
// and the payload's marker (odm-payload.json) is written last, so a tree is
// only ever taken for a finished one once everything else is in it
// (payload-store.ts).
export async function materializeRunTree(payloadDir: string, runDir: string, rendererDir: string): Promise<void> {
  const marker = path.join(payloadDir, MARKER);
  await copyTree(payloadDir, runDir, marker);
  restoreModuleDirs(runDir);
  await restoreLocalAssets(runDir, rendererDir);
  if (fs.existsSync(marker)) {
    await PayloadStore.writeMarker(runDir, await fs.promises.readFile(marker));
  }
}

// Renames every MODULES_DIR back to node_modules, deepest first so a
// rename never invalidates a path still to be visited.
export function restoreModuleDirs(root: string): number {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      walk(full);
      if (entry.name === MODULES_DIR) found.push(full);
    }
  };
  walk(root);
  for (const dir of found) fs.renameSync(dir, path.join(path.dirname(dir), "node_modules"));
  return found.length;
}

export type MakeLink = (target: string, link: string) => void;

export interface AliasOptions {
  // Every alias a copy of its package, never a link: the Microsoft Store
  // package (above).
  copy?: boolean;
  // The tests' way in.
  makeLink?: MakeLink;
}

// Whether this process runs from the Microsoft Store package. Electron says
// so of its own process only (process.windowsStore), and the world is also
// started by the same binary in Node mode (the release's install check),
// where it does not; a package is always installed under a WindowsApps
// folder, on whichever drive.
export function runsFromStorePackage(
  execPath: string = process.execPath,
  platform: string = process.platform,
  windowsStore: boolean = process.windowsStore === true,
): boolean {
  return windowsStore || (platform === "win32" && /[\\/]WindowsApps[\\/]/i.test(execPath));
}

// Puts every alias in ALIASES_FILE at its name under `root`'s node_modules,
// in place: a link to its package, or with `copy` a copy of it. An alias
// already there and good is left alone; a link that reaches nothing (a
// junction made in local-server.new, or a package folder gone) or something
// else is replaced, as is any link at all when copies are asked for; and a
// plain folder at an alias name is a copy made earlier, or somebody's own,
// and left alone. Answers how many it made. Cheap when all is well, so it
// runs before every start.
export function linkModuleAliases(root: string, options: AliasOptions = {}): number {
  const file = path.join(root, ALIASES_FILE);
  if (!fs.existsSync(file)) return 0;
  const aliases = JSON.parse(fs.readFileSync(file, "utf8")) as ModuleAliases;
  const modules = path.join(root, "node_modules");
  let made = 0;
  for (const [alias, real] of Object.entries(aliases)) {
    const target = path.join(modules, real);
    const link = path.join(modules, alias);
    if (!fs.existsSync(target)) continue;
    const state = aliasState(link, target);
    if (state === "copy" || (state === "link" && !options.copy)) continue;
    if (state !== "missing") removeLink(link);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    placeAlias(link, target, options);
    made += 1;
  }
  return made;
}

const junction: MakeLink = (target, link) => fs.symlinkSync(target, link, "junction");

// Links `link` to `target` by the path the tree is seen at, and when that
// link does not reach the package (or no link is wanted) copies the package
// there instead. A world started without one of these modules runs with no
// encryption and opens no campaign, so a copy that cannot be made stops the
// start.
function placeAlias(link: string, target: string, options: AliasOptions): void {
  if (!options.copy) {
    try {
      (options.makeLink ?? junction)(path.relative(path.dirname(link), target), link);
      if (aliasState(link, target) === "link") return;
      removeLink(link);
    } catch {
      // No link could be made here at all: the copy below.
    }
  }
  // Copied beside its name and renamed onto it, so a folder at an alias name
  // is always a whole package, whatever stopped the last copy.
  const partial = `${link}.copying`;
  try {
    fs.rmSync(partial, { recursive: true, force: true });
    fs.cpSync(target, partial, { recursive: true, dereference: true });
    fs.renameSync(partial, link);
  } catch (error) {
    try {
      fs.rmSync(partial, { recursive: true, force: true });
    } catch {
      // What stopped the copy may keep its leavings too; the next start clears them.
    }
    throw new Error(
      `The world's server files could not be put in place: ${link} could not be made from ${target} (${error instanceof Error ? error.message : String(error)}).`,
    );
  }
}

// What stands at an alias path: nothing, a folder of its own (a copy), a
// link that reaches the package, or a link that reaches nothing or the wrong
// place. A link is followed twice: through the OS (realpath native), so a
// junction's stored path and a folder's own path compare equal on Windows
// whatever their case, and the way Node's module loader walks a path, part
// by part and reading the link's stored target, which is how the server
// will come to the package.
function aliasState(link: string, target: string): "missing" | "copy" | "link" | "stale" {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(link);
  } catch {
    return "missing";
  }
  if (!stat.isSymbolicLink()) return "copy";
  try {
    if (fs.realpathSync.native(link) !== fs.realpathSync.native(target)) return "stale";
    fs.realpathSync(link);
    return "link";
  } catch {
    return "stale";
  }
}

// Removes a link without touching what it points at. Windows takes a
// directory junction off with either call depending on the Node build, so
// the second is tried when the first refuses.
function removeLink(link: string): void {
  try {
    fs.unlinkSync(link);
  } catch {
    fs.rmdirSync(link);
  }
}

// Reads and writes each file rather than copying it: the source
// sits inside app.asar when packaged, which Electron's fs only patches for
// the plain read calls (readFile, sync or promised).
export async function restoreLocalAssets(runDir: string, rendererDir: string): Promise<number> {
  const manifestFile = path.join(rendererDir, "game", "public", "manifest.json");
  if (!fs.existsSync(manifestFile)) return 0;
  const manifest = JSON.parse(await fs.promises.readFile(manifestFile, "utf8")) as LocalAssetManifest;
  let copied = 0;
  for (const [hostDir, files] of Object.entries(manifest)) {
    const from = path.join(rendererDir, localFolder(hostDir));
    const to = path.join(runDir, "public", ...hostDir.split("/").filter(Boolean));
    await fs.promises.mkdir(to, { recursive: true });
    await each(files, COPIES, async (file) => {
      const source = path.join(from, file);
      if (!fs.existsSync(source)) return;
      await fs.promises.writeFile(path.join(to, file), await fs.promises.readFile(source));
      copied += 1;
    });
  }
  return copied;
}
