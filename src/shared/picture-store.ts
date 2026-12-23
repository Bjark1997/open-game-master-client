// The pictures a player's hosts have already sent, kept between runs of the
// app: portraits, uploads and scene art sit behind the host's login, so the
// game screens fetch each with the player's token, and with nothing kept
// every start of the app downloaded a whole table's art again.
//
// Each sign-in has a cache of its own, named by a digest of its token, so
// one account is never shown what another one fetched, and a world that
// answers at a new address (one of the apps hosts it) still finds its
// pictures. Signing in anew at an address drops what the last sign-in there
// kept. Bounded two ways: a few sign-ins, and a byte cap for each.
//
// What goes wrong here (no room left, storage switched off) costs a
// download, never a picture. Pure over the browser's Cache Storage, so the
// tests run under plain Node.

export interface PictureCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
  // Oldest first, as Cache Storage lists them.
  keys(): Promise<readonly { url: string }[]>;
}

export interface PictureStoreDeps {
  caches: {
    open(name: string): Promise<PictureCache>;
    delete(name: string): Promise<boolean>;
    keys(): Promise<string[]>;
  };
  // Which sign-ins have a cache, the latest used first (localStorage).
  index: { read(): string | null; write(value: string): void };
  digest(text: string): Promise<string>;
  maxSessions?: number;
  maxBytes?: number;
}

export interface SavedPictures {
  read(path: string): Promise<Blob | null>;
  write(path: string, picture: Blob): Promise<void>;
}

export interface PictureStore {
  // The pictures of one sign-in.
  open(origin: string, token: string): Promise<SavedPictures>;
  // Forgets every picture of every sign-in.
  clear(): Promise<void>;
}

interface SessionEntry {
  name: string;
  origin: string;
}

const PREFIX = "odm-pictures-";
const SIZE_HEADER = "x-odm-bytes";
const MAX_SESSIONS = 4;
const MAX_BYTES = 128 * 1024 * 1024;

// Cache Storage keys are addresses. The host's own is left out, since it can
// change while the sign-in stays.
function keyFor(path: string): string {
  return `https://pictures.invalid${path}`;
}

function parseIndex(raw: string | null): SessionEntry[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry: Partial<SessionEntry> | null): entry is SessionEntry =>
      typeof entry?.name === "string" && typeof entry.origin === "string");
  } catch {
    return [];
  }
}

export function createPictureStore(deps: PictureStoreDeps): PictureStore {
  const { caches, index, digest, maxSessions = MAX_SESSIONS, maxBytes = MAX_BYTES } = deps;

  async function sweep(keep: ReadonlySet<string>): Promise<void> {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && !keep.has(name)) await caches.delete(name);
    }
  }

  function saved(cache: PictureCache): SavedPictures {
    // Known from the first write on, so a visit that fetches nothing new
    // does not count what is there.
    let total: number | null = null;
    let writing: Promise<void> = Promise.resolve();

    const sizeOf = async (key: string): Promise<number> =>
      Number((await cache.match(key))?.headers.get(SIZE_HEADER) ?? 0);

    async function add(path: string, picture: Blob): Promise<void> {
      const key = keyFor(path);
      if (total === null) {
        total = 0;
        for (const { url } of await cache.keys()) total += await sizeOf(url);
      }
      const replaced = await sizeOf(key);
      await cache.put(key, new Response(picture, {
        headers: { "content-type": picture.type, [SIZE_HEADER]: String(picture.size) },
      }));
      total += picture.size - replaced;
      if (total <= maxBytes) return;
      // The oldest go, down to a little under the cap so that the next
      // picture does not have to make room again.
      for (const { url } of await cache.keys()) {
        if (total <= maxBytes * 0.8) break;
        const size = await sizeOf(url);
        if (await cache.delete(url)) total -= size;
      }
    }

    return {
      async read(path) {
        try {
          const response = await cache.match(keyFor(path));
          if (!response) return null;
          const picture = await response.blob();
          return picture.size === Number(response.headers.get(SIZE_HEADER)) ? picture : null;
        } catch {
          return null;
        }
      },
      write(path, picture) {
        // One file that would push most of the others out is not kept.
        if (picture.size > maxBytes / 8) return Promise.resolve();
        writing = writing.then(() => add(path, picture)).catch(() => {
          // Counted afresh next time: this write may have stopped half way.
          total = null;
        });
        return writing;
      },
    };
  }

  return {
    async open(origin, token) {
      const name = PREFIX + (await digest(token));
      const others = parseIndex(index.read()).filter((entry) => entry.name !== name && entry.origin !== origin);
      const entries = [{ name, origin }, ...others].slice(0, maxSessions);
      index.write(JSON.stringify(entries));
      await sweep(new Set(entries.map((entry) => entry.name)));
      return saved(await caches.open(name));
    },
    async clear() {
      index.write("[]");
      await sweep(new Set());
    },
  };
}
