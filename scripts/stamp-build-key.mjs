// Writes this build's broker key into src/shared/build-key.ts, from the
// OGM_BROKER_KEY environment variable (the repository secret of that name).
// The release workflow runs it before each build; nothing else does, and
// the result is never committed.
//
// With no key it leaves the file alone and says so: a fork's releases and
// anything built by hand ask the broker unsigned. The project's own tagged
// releases must not go out that way by accident (after the broker stops
// serving unsigned callers they could not share by name or relay voice), so
// the workflow sets OGM_BROKER_KEY_REQUIRED there and a missing key stops
// the build.
//
// Run: OGM_BROKER_KEY=<id>.<secret> node scripts/stamp-build-key.mjs [file]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const target = process.argv[2] ? path.resolve(process.argv[2]) : path.join(repo, "src", "shared", "build-key.ts");
const key = (process.env.OGM_BROKER_KEY ?? "").trim();
const DECLARATION = /export const BROKER_BUILD_KEY: string = "[^"]*";/;

if (!key) {
  if (process.env.OGM_BROKER_KEY_REQUIRED === "true") {
    console.error("::error::OGM_BROKER_KEY is not set: this release would ask the tunnel broker unsigned.");
    process.exit(1);
  }
  console.log("::warning::No OGM_BROKER_KEY: this build's tunnel broker requests are unsigned.");
  process.exit(0);
}
// The shape the broker lists (workers/tunnel-broker/src/signature.js); the
// value itself is never printed.
if (!/^[a-z0-9-]{1,24}\.[A-Za-z0-9_-]{32,128}$/.test(key)) {
  console.error("::error::OGM_BROKER_KEY is not <id>.<secret> (a short lowercase id, a dot, 32 to 128 letters and digits).");
  process.exit(1);
}
const source = fs.readFileSync(target, "utf8");
if (!DECLARATION.test(source)) {
  console.error(`::error::${target} has no BROKER_BUILD_KEY declaration to stamp.`);
  process.exit(1);
}
fs.writeFileSync(target, source.replace(DECLARATION, `export const BROKER_BUILD_KEY: string = "${key}";`));
console.log(`Stamped broker key "${key.split(".")[0]}" into ${path.relative(repo, target)}.`);
