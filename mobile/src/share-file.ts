import { BASE64_SHAPE, MAX_DOWNLOAD_B64_CHARS } from "./download-relay";

// The phone's share sheet for a file the page built and the words to post
// with it: the server's Share dialog (a share card PNG, a character sheet
// PDF) through odmShell.shareFile (the server's src/lib/share/deliver.ts).
// The bytes are parked in the app cache, where the FileProvider can hand
// them to the app the player picks, and the sheet opens with the caption.
// Dependencies are injected so tests drive it against fakes; bridge.ts
// wires the real plugins in.

export interface ShareFileInput {
  name: string;
  mime: string;
  base64: string;
  text: string;
  title: string;
}

export interface FileSharerDeps {
  // The names inside a cache folder; [] when it is missing.
  listCache(path: string): Promise<string[]>;
  // Removes a cache file or folder and its contents.
  removeCache(path: string): Promise<void>;
  // Writes base64 bytes at a path under the app cache directory, creating
  // parent folders, and returns the resulting file:// uri.
  writeCache(path: string, base64: string): Promise<string>;
  // Opens the system share sheet for one file with a caption. Rejects with
  // a message containing "cancel" when the player backs out.
  share(input: { title: string; text: string; uri: string }): Promise<void>;
  // Shows the player a short message.
  notify(message: string): void;
  now(): number;
}

export const SHARE_FOLDER = "odm-share";
// Shares kept in the cache after a new one starts: the app the player
// picked may still be reading the last file when the next share begins, so
// a few stay. Older than a day, nothing is still reading it.
export const SHARE_KEEP = 3;
export const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_NAME_LENGTH = 80;
const MAX_TEXT_LENGTH = 4000;
const MAX_TITLE_LENGTH = 200;

// Only what the Share dialog makes. The share sheet reads the type from the
// extension, so the extension always follows the type and never the name.
const EXTENSION_BY_SHARE_MIME: Record<string, string> = {
  "image/png": ".png",
  "application/pdf": ".pdf",
};

function shareMime(mime: unknown): string {
  const type = typeof mime === "string" ? (mime.split(";")[0] ?? "").trim().toLowerCase() : "";
  return type in EXTENSION_BY_SHARE_MIME ? type : "";
}

// The file's name in the cache, one path segment: letters, digits, dot,
// dash and underscore, at most 80 characters, with the extension the type
// calls for. Android's MimeTypeMap finds no type for a file name with
// anything else in it, and the receiving app then gets "*/*" rather than a
// picture or a PDF.
export function shareFileName(name: unknown, mime: string): string {
  const extension = EXTENSION_BY_SHARE_MIME[mime] ?? "";
  const base = (typeof name === "string" ? name : "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .normalize("NFKD")
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]+/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, MAX_NAME_LENGTH - extension.length)
    .replace(/[._-]+$/, "");
  return `${stem || "share"}${extension}`;
}

// Everything arriving from a page is untrusted. Null for anything that is
// not a PNG or a PDF in base64 within the 40 MB the app hands off.
export function shareFileInput(raw: unknown): ShareFileInput | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Partial<Record<keyof ShareFileInput, unknown>>;
  const mime = shareMime(input.mime);
  if (!mime) return null;
  const base64 = typeof input.base64 === "string" ? input.base64 : "";
  if (!base64 || base64.length > MAX_DOWNLOAD_B64_CHARS || !BASE64_SHAPE.test(base64)) return null;
  return {
    name: shareFileName(input.name, mime),
    mime,
    base64,
    text: typeof input.text === "string" ? input.text.slice(0, MAX_TEXT_LENGTH) : "",
    title: typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH) : "",
  };
}

// Each share gets its own folder, named for when it started
// ("1765900000000-1"), so the file keeps the dialog's name and a share in
// flight is never overwritten. Returns the entries to remove before a new
// share: anything not named that way, anything older than a day, and all
// but the newest few.
export function staleShareEntries(
  names: string[],
  now: number,
  keep = SHARE_KEEP,
  maxAgeMs = SHARE_MAX_AGE_MS,
): string[] {
  const stale: string[] = [];
  const fresh: { name: string; at: number; seq: number }[] = [];
  for (const name of names) {
    const match = /^(\d{1,15})-(\d{1,9})$/.exec(name);
    const at = match ? Number(match[1]) : NaN;
    if (!match || !(now - at <= maxAgeMs)) stale.push(name);
    else fresh.push({ name, at, seq: Number(match[2]) });
  }
  fresh.sort((a, b) => b.at - a.at || b.seq - a.seq);
  return [...stale, ...fresh.slice(Math.max(0, keep)).map((entry) => entry.name)];
}

export function createFileSharer(deps: FileSharerDeps): {
  // True when the sheet handed the file on, false when the player backed
  // out or it could not be shared (the player has been told why).
  share(raw: unknown): Promise<boolean>;
} {
  // One sheet at a time: the plugin refuses a second while one is open, and
  // the sweep must not run while a file is being written.
  let queue: Promise<unknown> = Promise.resolve();
  let seq = 0;

  async function sweep(): Promise<void> {
    const names = await deps.listCache(SHARE_FOLDER).catch(() => [] as string[]);
    for (const name of staleShareEntries(names, deps.now())) {
      await deps.removeCache(`${SHARE_FOLDER}/${name}`).catch(() => undefined);
    }
  }

  async function run(input: ShareFileInput): Promise<boolean> {
    try {
      await sweep();
      seq += 1;
      const uri = await deps.writeCache(`${SHARE_FOLDER}/${deps.now()}-${seq}/${input.name}`, input.base64);
      await deps.share({ title: input.title, text: input.text, uri });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      // Backing out of the share sheet is a choice, not a failure.
      if (!/cancel/i.test(message)) {
        deps.notify(`Could not share ${input.name}. ${message || "Something went wrong."}`.trim());
      }
      return false;
    }
  }

  return {
    share(raw) {
      const input = shareFileInput(raw);
      if (!input) {
        deps.notify("That file cannot be shared from the app.");
        return Promise.resolve(false);
      }
      const next = queue.then(() => run(input));
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
