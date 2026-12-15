import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DISCORD_URL, GITHUB_URL } from "../src/shared/project-links.ts";
import { SHELL_LABELS } from "../src/renderer/shell-language.ts";

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// Windows checks the sources out with CRLF.
const read = (...parts) => fs.readFileSync(path.join(repo, ...parts), "utf8").replace(/\r\n/g, "\n");
const chrome = read("src", "renderer", "chrome.ts");
const body = (name) => {
  const start = chrome.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} is in chrome.ts`);
  return chrome.slice(start, chrome.indexOf("\n}\n", start));
};

test("the project's links go to the main repository and the permanent invite", () => {
  assert.equal(GITHUB_URL, "https://github.com/Lebbitheplow/open-game-master");
  assert.equal(DISCORD_URL, "https://discord.gg/B2tQFr3TYD");
  // The issue form's contact links name the same invite.
  assert.ok(read(".github", "ISSUE_TEMPLATE", "config.yml").includes(DISCORD_URL));
});

test("the title screen's corner links both, in a new window, by a translated name", () => {
  const links = body("communityLinks");
  assert.match(links, /DISCORD_URL/);
  assert.match(links, /GITHUB_URL/);
  assert.match(links, /target = "_blank"/);
  assert.match(links, /rel = "noopener noreferrer"/);
  // localizeShellLabel names nothing it has no line for: an icon-only link
  // whose label is missing from the table has no name at all.
  for (const label of ["Join us on Discord", "Open Game Master on GitHub"]) {
    assert.ok(links.includes(`"${label}"`), label);
    assert.equal(SHELL_LABELS[label]?.length, 3, label);
  }
  assert.match(body("topbar"), /if \(atHome\) bar\.append\(communityLinks\(\)\)/);
});

// The corner drops its links in a narrow window, so the footer must hold both.
test("the footer links both on every width", () => {
  const footer = body("legalLinks");
  assert.match(footer, /\["GitHub", GITHUB_URL\]/);
  assert.match(footer, /\["Discord", DISCORD_URL\]/);
});
