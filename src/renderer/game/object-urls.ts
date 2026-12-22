// Pictures and audio fetched with the player's token (portraits, uploads,
// generated art) live as object URLs. This is the bookkeeping around them:
// one cache per app session (kept across world entries, emptied when the
// host or the account changes, so a second look at a table does not
// download every portrait again but another account never sees the last
// one's private pictures), a byte cap beside the entry cap, and revocation
// deferred while anything still shows a URL. Behind it, the pictures a host
// calls unchanging are kept on the device between runs of the app
// (src/shared/picture-store.ts).
import type { HostClient } from "../api/host.js";
import { createObjectUrlCache, createRevokePool, type ObjectUrlEntry } from "../../shared/object-url-cache.js";
import { createPictureStore, type SavedPictures } from "../../shared/picture-store.js";

const MAX_ENTRIES = 256;
const MAX_BYTES = 96 * 1024 * 1024;

// Who was handed which URL. `document.querySelector` finds an element on
// the page, but a `new Image()` warming a picture or a detached `Audio`
// still playing a sting is only known from here. Weak, so an element the
// page dropped does not keep its URL alive.
const holders = new Map<string, Set<WeakRef<Element>>>();

export function hold(element: Element, url: string): void {
  if (!url.startsWith("blob:")) return;
  let set = holders.get(url);
  if (!set) {
    set = new Set();
    holders.set(url, set);
  }
  set.add(new WeakRef(element));
}

function shows(element: Element, url: string): boolean {
  if (element.getAttribute("src") === url || element.getAttribute("href") === url) return true;
  return "currentSrc" in element && (element as HTMLMediaElement).currentSrc === url;
}

function inUse(url: string): boolean {
  if (document.querySelector(`[src="${url}"], [href="${url}"]`)) return true;
  // A page may copy an element's address into a background.
  for (const styled of document.querySelectorAll('[style*="blob:"]')) {
    if ((styled as HTMLElement).style.cssText.includes(url)) return true;
  }
  const set = holders.get(url);
  if (!set) return false;
  for (const ref of set) {
    const element = ref.deref();
    if (!element) set.delete(ref);
    else if (shows(element, url)) return true;
  }
  if (set.size === 0) holders.delete(url);
  return false;
}

const pool = createRevokePool({
  inUse,
  revoke(url) {
    holders.delete(url);
    URL.revokeObjectURL(url);
  },
});

const cache = createObjectUrlCache({ maxEntries: MAX_ENTRIES, maxBytes: MAX_BYTES, retire: pool.retire });

const INDEX_KEY = "odm.pictures";

const pictures = createPictureStore({
  // Asked for at each use: a page without Cache Storage refuses here, and the
  // pictures are then downloaded as they always were.
  caches: {
    open: async (name) => window.caches.open(name),
    delete: async (name) => window.caches.delete(name),
    keys: async () => window.caches.keys(),
  },
  index: {
    read: () => window.localStorage.getItem(INDEX_KEY),
    write: (value) => window.localStorage.setItem(INDEX_KEY, value),
  },
  async digest(text) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  },
});

let holder = "";
// The kept pictures of the session above; null where none are kept.
let saved: Promise<SavedPictures | null> = Promise.resolve(null);

// A world on this device sends its pictures faster than a second copy of
// them would be worth.
function onThisDevice(origin: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$)/i.test(origin);
}

// Called on every world entry: the cache serves one session at a time (the
// host and the token that signed in to it), keyed by origin and path
// (query included, so a sized variant is its own entry).
export function keepObjectUrlsFor(client: HostClient): void {
  const session = `${client.origin}\n${client.session.token}`;
  if (holder === session) return;
  holder = session;
  cache.clear();
  saved = onThisDevice(client.origin)
    ? Promise.resolve(null)
    : pictures.open(client.origin, client.session.token).catch(() => null);
}

// Signing out, or forgetting a server: nothing fetched with that session
// stays cached.
export function forgetObjectUrls(): void {
  holder = "";
  cache.clear();
  void forgetSavedPictures();
}

// The pictures kept on the device, of every host: which of them were the
// forgotten server's cannot be told once it has changed address, and the
// others cost one more download.
export function forgetSavedPictures(): Promise<void> {
  saved = Promise.resolve(null);
  return pictures.clear().catch(() => undefined);
}

async function load(client: HostClient, path: string): Promise<ObjectUrlEntry> {
  // Taken before any wait: what this session asked for is never written among
  // the next one's pictures.
  const mine = saved;
  let blob = (await (await mine)?.read(path)) ?? null;
  if (!blob) {
    const file = await client.file(path);
    blob = file.blob;
    if (file.lasting && blob.type.startsWith("image/")) void (await mine)?.write(path, blob);
  }
  return { url: URL.createObjectURL(blob), bytes: blob.size };
}

export function objectUrlFor(client: HostClient, path: string): Promise<string> {
  return cache.get(`${client.origin}${path}`, () => load(client, path));
}

// Revokes what nothing shows any more; the rest waits for the next sweep.
export function sweepObjectUrls(): number {
  return pool.sweep();
}
