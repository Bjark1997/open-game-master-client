import fs from "node:fs";
import path from "node:path";
import { runsFromStorePackage } from "./run-tree";

// In the Microsoft Store package, Windows keeps every folder the app makes
// under AppData in the package's own folder
// (AppData\Local\Packages\<family>\LocalCache\Roaming) while the app goes
// on seeing it at the AppData path (run-tree.ts says more). Only the app
// and the package's own programs see it there. A program from outside the
// package that the app starts (git, Python, pip, ComfyUI, llama-server)
// runs outside that redirection, and so does Explorer: handed the AppData
// path, they meet a folder that is not there. The ComfyUI install then
// stopped at "Installing PyTorch" with its pieces split between the two
// folders, and "Show logs" opened an empty folder. So whatever the app hands
// to such a program is named by where it really is on the disk. The package
// itself reads and writes that folder directly, as it does its own
// LocalState.

export interface StoreRun {
  execPath: string;
  platform: string;
  windowsStore: boolean;
  env: Record<string, string | undefined>;
  exists: (file: string) => boolean;
}

function thisRun(): StoreRun {
  return {
    execPath: process.execPath,
    platform: process.platform,
    windowsStore: process.windowsStore === true,
    env: process.env,
    exists: fs.existsSync,
  };
}

// The package family the program runs from, read off its install folder
// (WindowsApps\<name>_<version>_<arch>_<resource id>_<publisher id>, the
// resource id usually empty): the family is the name and the publisher id.
export function packageFamily(execPath: string): string | null {
  const folder = /[\\/]WindowsApps[\\/]([^\\/]+)[\\/]/i.exec(execPath)?.[1];
  const parts = folder?.split("_") ?? [];
  return parts.length === 5 && parts[0] && parts[4] ? `${parts[0]}_${parts[4]}` : null;
}

// Where the Store package really keeps `file`, a path under the roaming
// AppData; null outside the package, for a path elsewhere, or when the
// package's folder is not where it should be (nothing is then moved).
export function packageCopyOf(file: string, run: StoreRun = thisRun()): string | null {
  if (!runsFromStorePackage(run.execPath, run.platform, run.windowsStore)) return null;
  const family = packageFamily(run.execPath);
  const appData = run.env.APPDATA;
  const localAppData = run.env.LOCALAPPDATA;
  if (!family || !appData || !localAppData) return null;
  const relative = path.win32.relative(appData, file);
  if (!relative || relative.startsWith("..") || path.win32.isAbsolute(relative)) return null;
  const packageDir = path.win32.join(localAppData, "Packages", family);
  if (!run.exists(packageDir)) return null;
  return path.win32.join(packageDir, "LocalCache", "Roaming", relative);
}

// A folder the app hands to programs from outside the package: always the
// package's copy in the Store package, the folder as given anywhere else.
// A Store copy that once ran beside the installer's copy and found this
// folder already made in the real AppData starts it again in its own.
export function sharedWithOutside(dir: string, run: StoreRun = thisRun()): string {
  return packageCopyOf(dir, run) ?? dir;
}

// A file or folder to show in Explorer: the package's copy when that is
// where it is, the path as given when the real AppData holds it (made there
// by the installer's copy before the Store's ran).
export function shownOutside(file: string, run: StoreRun = thisRun()): string {
  const copy = packageCopyOf(file, run);
  return copy && run.exists(copy) ? copy : file;
}
