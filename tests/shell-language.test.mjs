import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { serverDir as findServerDir } from "../scripts/server-dir.mjs";
import {
  APP_LANGUAGES, SHELL_LABELS, appLanguage, formatShellText, isAppLanguageChoice, readAppLanguageChoice, shellText,
} from "../src/renderer/shell-language.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalogDir = path.join(findServerDir(repo), "src", "lib", "i18n");

test("the shell offers every interface language and automatic mode", () => {
  assert.deepEqual(APP_LANGUAGES.map(([value]) => value), ["auto", "en", "fr", "es", "de"]);
  assert.equal(isAppLanguageChoice("de"), true);
  assert.equal(isAppLanguageChoice("it"), false);
});

test("the first shell paint reads the existing reader preference", () => {
  const values = new Map([["odm.locale", "de"], ["campaign.language", "spanish"]]);
  const storage = { getItem: (key) => values.get(key) ?? null };
  assert.equal(readAppLanguageChoice(storage), "de");
  assert.equal(appLanguage(readAppLanguageChoice(storage), "en"), "de");
  assert.equal(values.get("campaign.language"), "spanish");
  values.set("odm.locale", "bogus");
  assert.equal(readAppLanguageChoice(storage), "auto");
  assert.equal(readAppLanguageChoice({ getItem() { throw new Error("blocked"); } }), "auto");
});

test("automatic follows the currently resolved locale, with English fallback", () => {
  assert.equal(appLanguage("auto", "es-MX"), "es");
  assert.equal(appLanguage("auto", "fr-CA"), "fr");
  assert.equal(appLanguage("auto", "pt-BR"), "en");
  assert.equal(appLanguage("en", "de"), "en");
});

test("shell navigation and first-run AI choices use the selected language", () => {
  assert.equal(shellText("Story AI", "de"), "Erzähler-KI");
  assert.equal(shellText("Settings", "es"), "Ajustes");
  assert.equal(shellText("No AI", "fr"), "Sans IA");
  assert.equal(shellText("Campaign-specific title", "de"), "Campaign-specific title");
  assert.equal(shellText("constructor", "fr"), "constructor");
});

// The shell's few words and the game's catalogs are read side by side: the
// title bar says Rulebook, the world's menu says Rulebook, and a French reader
// met "Votre première histoire" in one and "Ton premier conte" in the other.
test("shell words read as the server's catalogs read them", { skip: !fs.existsSync(path.join(catalogDir, "fr.json")) }, () => {
  const catalogs = { de: 0, fr: 1, es: 2 };
  for (const [language, index] of Object.entries(catalogs)) {
    const { messages } = JSON.parse(fs.readFileSync(path.join(catalogDir, `${language}.json`), "utf8"));
    for (const [key, values] of Object.entries(SHELL_LABELS)) {
      if (Object.hasOwn(messages, key)) assert.equal(values[index], messages[key], `${language} "${key}"`);
    }
  }
});

test("the shell's French says tu, as the catalogs do", () => {
  for (const [key, [, fr]] of Object.entries(SHELL_LABELS)) {
    assert.doesNotMatch(fr, /\b(vous|votre|vos)\b/i, key);
  }
});

test("German includes entry and AI setup copy without changing the existing fallback", () => {
  for (const [english, german] of [
    ["Name your adventurer", "Wie heißt dein Abenteurer?"],
    ["Room code, server address or invite link", "Raumcode, Serveradresse oder Einladungslink"],
    ["Connect your OpenAI API key", "OpenAI-API-Schlüssel hinterlegen"],
    ["Install speech to text", "Spracheingabe installieren"],
  ]) {
    assert.equal(shellText(english, "de"), german);
    for (const language of ["en", "es", "fr"]) assert.equal(shellText(english, language), english);
  }
  assert.equal(shellText("Save and play", "de"), "Speichern und losspielen");
});

test("German hardware copy formats measured values but preserves model names", () => {
  const format = "Free and private: this computer runs {model}, a {size} GB download the app sets up for you.";
  const values = { model: "Qwen3.6-35B-A3B", size: 16.9 };
  assert.match(formatShellText(format, values, "de"), /Qwen3\.6-35B-A3B.*16,9 GB/);
  assert.match(formatShellText(format, values, "en"), /Qwen3\.6-35B-A3B.*16\.9 GB/);
});
