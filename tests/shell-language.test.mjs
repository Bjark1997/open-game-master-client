import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { serverDir as findServerDir } from "../scripts/server-dir.mjs";
import {
  APP_LANGUAGES, SHELL_LABELS, SHELL_RU, SHELL_TR, SHELL_ZH, appLanguage, formatShellText, isAppLanguageChoice, readAppLanguageChoice, shellText,
} from "../src/renderer/shell-language.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalogDir = path.join(findServerDir(repo), "src", "lib", "i18n");

test("the shell offers every interface language and automatic mode", () => {
  assert.deepEqual(APP_LANGUAGES.map(([value]) => value), ["auto", "en", "fr", "es", "de", "zh", "tr", "ru"]);
  assert.deepEqual(APP_LANGUAGES.find(([value]) => value === "ru"), ["ru", "Русский"]);
  assert.equal(isAppLanguageChoice("ru"), true);
  assert.deepEqual(APP_LANGUAGES.find(([value]) => value === "tr"), ["tr", "Türkçe"]);
  assert.equal(isAppLanguageChoice("tr"), true);
  assert.equal(isAppLanguageChoice("zh"), true);
  assert.equal(isAppLanguageChoice("de"), true);
  assert.equal(isAppLanguageChoice("it"), false);
});

test("the first shell paint reads the existing reader preference", () => {
  const values = new Map([["odm.locale", "de"], ["campaign.language", "spanish"]]);
  const storage = { getItem: (key) => values.get(key) ?? null };
  assert.equal(readAppLanguageChoice(storage), "de");
  assert.equal(appLanguage(readAppLanguageChoice(storage), "en"), "de");
  assert.equal(values.get("campaign.language"), "spanish");
  values.set("odm.locale", "tr");
  assert.equal(readAppLanguageChoice(storage), "tr");
  assert.equal(appLanguage(readAppLanguageChoice(storage), "en"), "tr");
  values.set("odm.locale", "bogus");
  assert.equal(readAppLanguageChoice(storage), "auto");
  assert.equal(readAppLanguageChoice({ getItem() { throw new Error("blocked"); } }), "auto");
});

test("automatic follows the currently resolved locale, with English fallback", () => {
  assert.equal(appLanguage("auto", "es-MX"), "es");
  assert.equal(appLanguage("auto", "fr-CA"), "fr");
  assert.equal(appLanguage("auto", "pt-BR"), "en");
  assert.equal(appLanguage("auto", "zh-CN"), "zh");
  assert.equal(appLanguage("auto", "tr"), "tr");
  assert.equal(appLanguage("auto", "tr-TR"), "tr");
  assert.equal(appLanguage("en", "tr-TR"), "en");
  assert.equal(appLanguage("auto", "ru-RU"), "ru");
  assert.equal(appLanguage("en", "de"), "en");
});

test("shell navigation and first-run AI choices use the selected language", () => {
  assert.equal(shellText("Story AI", "de"), "Erzähler-KI");
  assert.equal(shellText("Admin panel", "de"), "Admin-Bereich");
  assert.equal(shellText("Settings", "es"), "Ajustes");
  assert.equal(shellText("A person at the table", "fr"), "Une personne à la table");
  assert.equal(shellText("Campaign-specific title", "de"), "Campaign-specific title");
  assert.equal(shellText("constructor", "fr"), "constructor");
  assert.equal(shellText("Settings", "zh"), "设置");
  assert.equal(shellText("Campaign-specific title", "zh"), "Campaign-specific title");
  assert.equal(shellText("constructor", "zh"), "constructor");
  assert.equal(shellText("Settings", "tr"), "Ayarlar");
  assert.equal(shellText("Room code", "tr"), "Oda kodu");
  assert.equal(shellText("Campaign-specific title", "tr"), "Campaign-specific title");
  assert.equal(shellText("constructor", "tr"), "constructor");
  assert.equal(shellText("Terms", "en"), "Terms");
  assert.equal(shellText("Settings", "ru"), "Настройки");
  assert.equal(shellText("Campaign-specific title", "ru"), "Campaign-specific title");
  assert.equal(shellText("constructor", "ru"), "constructor");
});

// The shell's few words and the game's catalogs are read side by side: the
// title bar says Rulebook, the world's menu says Rulebook, and a French reader
// met "Votre première histoire" in one and "Ton premier conte" in the other.
test("shell words read as the server's catalogs read them", { skip: !fs.existsSync(path.join(catalogDir, "fr.json")) }, () => {
  const catalogs = { de: 0, fr: 1, es: 2 };
  for (const [language, index] of Object.entries(catalogs)) {
    const { messages } = JSON.parse(fs.readFileSync(path.join(catalogDir, `${language}.json`), "utf8"));
    for (const [key, values] of Object.entries(SHELL_LABELS)) {
      // A line a language does not carry yet reads English in the shell.
      if (values[index] !== undefined && Object.hasOwn(messages, key)) assert.equal(values[index], messages[key], `${language} "${key}"`);
    }
  }
});

test("the shell's French says tu, as the catalogs do", () => {
  for (const [key, [, fr]] of Object.entries(SHELL_LABELS)) {
    if (fr === undefined) continue;
    assert.doesNotMatch(fr, /\b(vous|votre|vos)\b/i, key);
  }
});

test("German includes entry and AI setup copy without changing the existing fallback", () => {
  for (const [english, german] of [
    ["Name your adventurer", "Wie heißt dein Abenteurer?"],
    ["Room code, server address or invite link", "Raumcode, Serveradresse oder Einladungslink"],
    ["Connect an OpenAI-compatible API key", "OpenAI-kompatiblen API-Schlüssel hinterlegen"],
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
  // French and Spanish write the comma too, around English words for now.
  assert.match(formatShellText(format, values, "fr"), /this computer runs Qwen3\.6-35B-A3B, a 16,9 GB/);
  assert.match(formatShellText(format, values, "es"), /this computer runs Qwen3\.6-35B-A3B, a 16,9 GB/);
});

// One table for every language: the German lines sit in it beside the
// first words, so a French or Spanish word is added to a line and no code
// changes. A table of German's own had also slipped past the check above.
test("every shell line is in the one table, whole or German so far", () => {
  const source = fs.readFileSync(path.join(repo, "src", "renderer", "shell-language.ts"), "utf8");
  assert.doesNotMatch(source, /language === "de" &&|GERMAN_SHELL_TEXT/);
  for (const [key, values] of Object.entries(SHELL_LABELS)) {
    assert.ok(values.length === 1 || values.length === 3, key);
    for (const said of values) {
      assert.deepEqual([...said.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), key);
    }
  }
  assert.equal(shellText("{agent} was not found on this machine.", "de"), shellText("{agent} was not found on this computer.", "de"));
  assert.equal(shellText("Your world on this computer", "de"), "Deine Welt auf diesem Computer");
});

// Simplified Chinese has its own table (SHELL_ZH): every
// shell line has its Chinese, each keeps the English line's placeholders, and
// a word the server's zh.json also carries reads the same in both.
test("the shell's Chinese covers every line and reads as the server's catalog", () => {
  for (const key of Object.keys(SHELL_LABELS)) assert.ok(Object.hasOwn(SHELL_ZH, key), key);
  for (const [key, said] of Object.entries(SHELL_ZH)) {
    assert.deepEqual([...said.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), key);
    assert.doesNotMatch(said, /您/, key);
  }
  const file = path.join(catalogDir, "zh.json");
  if (!fs.existsSync(file)) return;
  const { messages } = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [key, said] of Object.entries(SHELL_ZH)) {
    if (Object.hasOwn(messages, key)) assert.equal(said, messages[key], `zh "${key}"`);
  }
  assert.equal(formatShellText("{size} GB of graphics memory", { size: 16.9 }, "zh"), "16.9 GB 显存");
});

test("the shell's Turkish covers the full catalog and preserves interpolation", () => {
  for (const key of Object.keys(SHELL_ZH)) assert.ok(Object.hasOwn(SHELL_TR, key), key);
  for (const [key, said] of Object.entries(SHELL_TR)) {
    const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(placeholders(said), placeholders(key), key);
  }
  assert.equal(formatShellText("{size} GB of graphics memory", { size: 16.9 }, "tr"), "16,9 GB grafik belleği");
  assert.equal(formatShellText("{origin}, server {version}", { origin: "play.example.com", version: "0.46.0" }, "tr"), "play.example.com, sunucu 0.46.0");
});

const turkishCatalog = path.join(catalogDir, "tr.json");
test("the shell's Turkish uses the same terms as the game's Turkish catalog", { skip: !fs.existsSync(turkishCatalog) }, () => {
  const { messages } = JSON.parse(fs.readFileSync(turkishCatalog, "utf8"));
  assert.equal(messages.Language, "Dil");
  for (const [key, said] of Object.entries(SHELL_TR)) {
    if (Object.hasOwn(messages, key)) assert.equal(said, messages[key], `tr "${key}"`);
  }
});

test("the shell's Russian covers every line and preserves interpolation", () => {
  for (const key of Object.keys(SHELL_TR)) assert.ok(Object.hasOwn(SHELL_RU, key), key);
  for (const [key, said] of Object.entries(SHELL_RU)) {
    const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(placeholders(said), placeholders(key), key);
  }
  assert.equal(formatShellText("{size} GB of graphics memory", { size: 16.9 }, "ru").startsWith("16,9"), true);
});

const russianCatalog = path.join(catalogDir, "ru.json");
test("the shell's Russian uses the same terms as the game's Russian catalog", { skip: !fs.existsSync(russianCatalog) }, () => {
  const { messages } = JSON.parse(fs.readFileSync(russianCatalog, "utf8"));
  assert.equal(messages.Language, "Язык");
  for (const [key, said] of Object.entries(SHELL_RU)) {
    if (Object.hasOwn(messages, key)) assert.equal(said, messages[key], `ru "${key}"`);
  }
});
