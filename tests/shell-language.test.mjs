import assert from "node:assert/strict";
import test from "node:test";
import {
  APP_LANGUAGES, appLanguage, isAppLanguageChoice, readAppLanguageChoice, shellText,
} from "../src/renderer/shell-language.ts";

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
