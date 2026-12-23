// The pictures kept between runs of the app (src/shared/picture-store.ts),
// over a stand-in for the browser's Cache Storage.
import assert from "node:assert/strict";
import test from "node:test";
import { createPictureStore } from "../dist/shared/picture-store.js";

function storage() {
  const all = new Map();
  let index = null;
  const makeCache = () => {
    const kept = new Map();
    return {
      match: async (key) => kept.get(key)?.clone(),
      put: async (key, response) => {
        kept.delete(key);
        kept.set(key, response);
      },
      delete: async (key) => kept.delete(key),
      keys: async () => [...kept.keys()].map((url) => ({ url })),
    };
  };
  return {
    all,
    deps: {
      caches: {
        open: async (name) => {
          if (!all.has(name)) all.set(name, makeCache());
          return all.get(name);
        },
        delete: async (name) => all.delete(name),
        keys: async () => [...all.keys()],
      },
      index: { read: () => index, write: (value) => (index = value) },
      digest: async (text) => `digest-of-${text}`,
    },
  };
}

const picture = (bytes, type = "image/webp") => new Blob([new Uint8Array(bytes)], { type });
const A = "https://a.example";
const B = "https://b.example";

test("a picture fetched in one run is there in the next, sized variants apart", async () => {
  const { deps } = storage();
  const first = await createPictureStore(deps).open(A, "tok");
  assert.equal(await first.read("/uploads/x.png"), null);
  await first.write("/uploads/x.png", picture(10));
  await first.write("/uploads/x.png?w=256", picture(3));
  const next = await createPictureStore(deps).open(A, "tok");
  const kept = await next.read("/uploads/x.png");
  assert.equal(kept.size, 10);
  assert.equal(kept.type, "image/webp");
  assert.equal((await next.read("/uploads/x.png?w=256")).size, 3);
});

test("a world at a new address keeps its pictures; another account never sees them", async () => {
  const { deps, all } = storage();
  const store = createPictureStore(deps);
  await (await store.open(A, "tok")).write("/uploads/x.png", picture(10));
  assert.ok(await (await store.open(B, "tok")).read("/uploads/x.png"), "the same sign-in, moved");
  const other = await store.open(B, "someone-else");
  assert.equal(await other.read("/uploads/x.png"), null);
  assert.deepEqual([...all.keys()], ["odm-pictures-digest-of-someone-else"], "a new sign-in drops the last one's");
});

test("forgetting leaves nothing behind, and a late write does not bring it back", async () => {
  const { deps, all } = storage();
  const store = createPictureStore(deps);
  all.set("somebody-elses-cache", {});
  const session = await store.open(A, "tok");
  await session.write("/uploads/x.png", picture(10));
  await store.clear();
  await session.write("/uploads/y.png", picture(10));
  assert.deepEqual([...all.keys()], ["somebody-elses-cache"]);
  assert.equal(await (await store.open(A, "tok")).read("/uploads/y.png"), null);
});

test("a few sign-ins are kept, the latest used", async () => {
  const { deps, all } = storage();
  const store = createPictureStore({ ...deps, maxSessions: 2 });
  await store.open("https://1.example", "one");
  await store.open("https://2.example", "two");
  await store.open("https://1.example", "one");
  await store.open("https://3.example", "three");
  assert.deepEqual([...all.keys()].sort(), ["odm-pictures-digest-of-one", "odm-pictures-digest-of-three"]);
});

test("past the byte cap the oldest go, and one huge file is not kept at all", async () => {
  const { deps } = storage();
  const session = await createPictureStore({ ...deps, maxBytes: 100 }).open(A, "tok");
  // Ten of ten bytes fill it; the eleventh takes it down to 80.
  await Promise.all(Array.from({ length: 11 }, (_, i) => session.write(`/uploads/${i}`, picture(10))));
  const left = [];
  for (let i = 0; i < 11; i++) if (await session.read(`/uploads/${i}`)) left.push(i);
  assert.deepEqual(left, [3, 4, 5, 6, 7, 8, 9, 10]);
  // Writing the same picture again does not count it twice.
  for (let i = 0; i < 5; i++) await session.write("/uploads/10", picture(10));
  assert.ok(await session.read("/uploads/3"));
  await session.write("/uploads/huge", picture(13));
  assert.equal(await session.read("/uploads/huge"), null);
  // A later run counts what it finds before it adds.
  const later = await createPictureStore({ ...deps, maxBytes: 100 }).open(A, "tok");
  for (const name of ["a", "b", "c"]) await later.write(`/uploads/${name}`, picture(10));
  assert.equal(await later.read("/uploads/3"), null);
  assert.ok(await later.read("/uploads/c"));
});

test("storage that fails costs a download, never an error", async () => {
  const { deps } = storage();
  const broken = {
    match: async () => { throw new Error("no"); },
    put: async () => { throw new Error("quota"); },
    delete: async () => false,
    keys: async () => [],
  };
  const store = createPictureStore({ ...deps, caches: { ...deps.caches, open: async () => broken } });
  const session = await store.open(A, "tok");
  assert.equal(await session.read("/uploads/x"), null);
  await session.write("/uploads/x", picture(5));
});

test("an index that will not parse is started over", async () => {
  const { deps } = storage();
  for (const value of ["{", "null", '[null, 3, {"name": 1}]']) {
    deps.index.write(value);
    assert.ok(await createPictureStore(deps).open(A, "tok"));
    assert.deepEqual(JSON.parse(deps.index.read()), [{ name: "odm-pictures-digest-of-tok", origin: A }]);
  }
});
