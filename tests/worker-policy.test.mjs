import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The adventure PDF import reads the book with pdf.js in a worker the page
// starts from a blob (the server's src/lib/pdf-import/read-pdf.ts: the
// worker's script is fetched from the app's own copy, since the page's
// origin is not the host's). The desktop page named no worker-src, so
// script-src 'self' spoke for workers and refused the blob: Chromium handed
// back a worker that never ran, and "Import an adventure PDF" sat on
// "Opening the book..." with no request sent (0.33.3 on macOS). Both shells'
// pages must let that worker start, and neither may pay for it by letting
// the page itself run scripts from a blob.

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PAGES = { desktop: path.join(repo, "src", "renderer", "index.html"), android: path.join(repo, "mobile", "src", "index.html") };

// The page's policy as directive name to its sources.
function policy(file) {
  const html = fs.readFileSync(file, "utf8");
  const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html);
  assert.ok(meta, `${path.relative(repo, file)} has no Content-Security-Policy`);
  return new Map(
    meta[1]
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name, sources]),
  );
}

for (const [shell, file] of Object.entries(PAGES)) {
  test(`the ${shell} page lets the PDF reader's blob worker start`, () => {
    const workers = policy(file).get("worker-src");
    assert.ok(workers, "worker-src must be named: without it script-src speaks for workers and refuses a blob");
    assert.ok(workers.includes("blob:"), `worker-src ${workers.join(" ")}`);
    assert.ok(workers.includes("'self'"), `worker-src ${workers.join(" ")}`);
  });

  test(`the ${shell} page's own scripts still never come from a blob or a string`, () => {
    const directives = policy(file);
    assert.deepEqual(directives.get("default-src"), ["'none'"]);
    const scripts = directives.get("script-src") ?? [];
    for (const source of ["blob:", "data:", "'unsafe-eval'", "*", "https:", "http:"]) {
      assert.ok(!scripts.includes(source), `script-src must not allow ${source}`);
    }
  });
}
