import assert from "node:assert/strict";
import test from "node:test";
import { hostHeaders, hostRelativePath } from "../dist/shared/host-fetch.js";

// A host page's fetch reaches the host whether it passes a root-relative
// string or a Request (whose url is absolute, resolved against the app's
// own page); an address elsewhere is left alone.
test("root-relative strings and same-origin absolute URLs are host paths", () => {
  const desktop = "file:///opt/odm/dist/renderer/index.html";
  const android = "https://localhost/index.html";
  assert.equal(hostRelativePath("/api/campaigns?x=1", desktop), "/api/campaigns?x=1");
  assert.equal(hostRelativePath("//cdn.example/x.png", desktop), null);
  assert.equal(hostRelativePath("file:///api/campaigns", desktop), "/api/campaigns");
  assert.equal(hostRelativePath("https://localhost/api/campaigns?a=b#frag", android), "/api/campaigns?a=b");
  assert.equal(hostRelativePath("https://localhost/api/campaigns", desktop), null, "another origin is not the host");
  assert.equal(hostRelativePath("http://10.0.0.5:3000/api/campaigns", android), null);
  assert.equal(hostRelativePath("data:text/plain,hi", android), null);
  assert.equal(hostRelativePath("not a url", "not a base"), null);
});

test("a file the page built itself stays in the page", () => {
  // A blob: URL's origin is the page's own, so it looked like a host path,
  // and the Android download bridge's fetch of a page-built PDF went to
  // "<host>http://localhost/<uuid>".
  assert.equal(hostRelativePath("blob:https://localhost/1db77b1b-762b-410c-9290-391e624cd52a", "https://localhost/index.html"), null);
  assert.equal(hostRelativePath("blob:http://127.0.0.1:44363/1db77b1b", "http://127.0.0.1:44363/index.html"), null);
  assert.equal(hostRelativePath("blob:null/1db77b1b", "file:///opt/odm/dist/renderer/index.html"), null);
});

test("a Request made by the page resolves to a host path", () => {
  const request = new globalThis.Request("https://localhost/api/campaigns/c1/messages", { method: "POST", body: "{}" });
  assert.equal(hostRelativePath(request.url, "https://localhost/index.html"), "/api/campaigns/c1/messages");
  const elsewhere = new globalThis.Request("https://example.com/api/x");
  assert.equal(hostRelativePath(elsewhere.url, "https://localhost/index.html"), null);
});

test("every request says the language the reader chose, and a page's own choice stands", () => {
  const plain = hostHeaders({ "Content-Type": "application/json" }, "tok", "zh");
  assert.equal(plain.get("x-odm-locale"), "zh");
  assert.equal(plain.get("authorization"), "Bearer tok");
  assert.equal(plain.get("x-odm-client"), "shell");
  assert.equal(plain.get("content-type"), "application/json");
  assert.equal(hostHeaders(undefined, "tok", "auto").has("x-odm-locale"), false, "the device's language stands");
  assert.equal(hostHeaders({ "X-Odm-Locale": "fr" }, "tok", "zh").get("x-odm-locale"), "fr");
});
