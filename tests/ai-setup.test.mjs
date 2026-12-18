import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  FAST_COST_NOTE,
  KEY_PROVIDERS,
  MEDIA_MODELS_PATH,
  NO_SAVED_AI,
  STORY_MODELS_PATH,
  harnessFastModel,
  harnessPatch,
  keySwitch,
  providerForUrl,
  mediaNotice,
  openAiFastModel,
  keyPatch,
  saveKeyDoor,
  savedAiFrom,
  savedMediaModels,
  storyModelsFrom,
  storyModelsRequest,
} from "../dist/shared/ai-setup.js";
import { serverDir as findServerDir } from "../scripts/server-dir.mjs";
// The server's rules speak the reader's language since 0.38.0 and take the
// translator first; these checks read them in English, the source.
const enT = (key, vars = {}) => key.replace(/\{(\w+)\}/g, (slot, name) => (name in vars ? String(vars[name]) : slot));

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serverDir = findServerDir(repo);
const serverSpeedTier = path.join(serverDir, "src", "lib", "speed-tier.ts");

const setup = (apiKey, model = "", utilityModel = "") => ({ choice: "key", apiKey, model, utilityModel });
const openAiConfig = (text) => ({
  config: { text: { provider: "custom", customBaseUrl: "https://api.openai.com/v1", ...text } },
});

test("one key covers the storyteller, the utility model and the pictures", () => {
  const built = keyPatch(setup(" sk-1 ", "my-storyteller"), NO_SAVED_AI);
  assert.equal(built.patch.text.customApiKey, "sk-1");
  assert.equal(built.patch.text.utilityApiKey, "sk-1");
  assert.equal(built.patch.images.openaiApiKey, "sk-1");
  assert.equal(built.patch.images.defaultBackend, "openai");
  assert.equal(built.patch.text.customModel, "my-storyteller");
  assert.equal(built.patch.text.utilityModel, "my-storyteller", "a blank utility model follows the storyteller");
});

// The server names no model (its PR 298), and neither does the door: the
// storyteller is the player's pick from what the key lists.
test("no storyteller model is invented: a blank one is refused", () => {
  assert.deepEqual(keyPatch(setup("sk-1", "  "), NO_SAVED_AI), { error: "Choose the Game Master model from the ones your key lists." });
  assert.deepEqual(keyPatch(setup("", ""), { keySaved: true, baseUrl: "https://api.openai.com/v1", model: "", utilityModel: "" }), {
    error: "Choose the Game Master model from the ones your key lists.",
  });
});

test("a blank key is refused until the device holds one, then it means keep", () => {
  assert.deepEqual(keyPatch(setup(""), NO_SAVED_AI), { error: "Enter the API key." });
  const built = keyPatch(setup("", "gpt-5.4-mini", "gpt-5-nano"), { keySaved: true, baseUrl: "https://api.openai.com/v1", model: "", utilityModel: "" });
  assert.equal(built.patch.text.customModel, "gpt-5.4-mini");
  assert.equal(built.patch.text.utilityModel, "gpt-5-nano");
  // Omitted, not blank: the server reads a missing key as keep and "" as clear.
  assert.equal("customApiKey" in built.patch.text, false);
  assert.equal("utilityApiKey" in built.patch.text, false);
  assert.equal("openaiApiKey" in built.patch.images, false);
});

// The door takes a key for any provider that speaks OpenAI's API. Only
// OpenAI's key paints, reads aloud and runs the Fast tier, so another
// provider's key writes the storyteller alone.
test("another provider's key tells the story at its own address and leaves the pictures alone", () => {
  const built = keyPatch({ ...setup(" gsk_1 ", "llama-big"), provider: "groq", fast: true, utilityFast: true }, NO_SAVED_AI);
  assert.equal(built.patch.text.customBaseUrl, "https://api.groq.com/openai/v1");
  assert.equal(built.patch.text.utilityBaseUrl, "https://api.groq.com/openai/v1");
  assert.equal(built.patch.text.customApiKey, "gsk_1");
  assert.equal(built.patch.text.speed, "", "Fast is OpenAI's tier");
  assert.equal(built.patch.text.utilitySpeed, "");
  assert.equal("images" in built.patch, false);
  const typed = keyPatch({ ...setup("key-1", "model-x"), provider: "other", baseUrl: "llm.example.com" }, NO_SAVED_AI);
  assert.equal(typed.patch.text.customBaseUrl, "https://llm.example.com/v1");
  assert.deepEqual(keyPatch({ ...setup("key-1", "model-x"), provider: "other", baseUrl: " " }, NO_SAVED_AI), {
    error: "Enter your provider's address, as its documentation gives it.",
  });
  assert.equal("error" in keyPatch({ ...setup("key-1", "model-x"), provider: "other", baseUrl: "http://127.0.0.1:8001" }, NO_SAVED_AI), true, "a local server is the local door's");
});

test("a saved key is kept only at the address it was saved for", () => {
  const savedOpenAi = { keySaved: true, baseUrl: "https://api.openai.com/v1", model: "", utilityModel: "" };
  assert.deepEqual(keyPatch({ ...setup("", "model-x"), provider: "openrouter" }, savedOpenAi), { error: "Enter the API key." });
  const savedGroq = { keySaved: true, baseUrl: "https://api.groq.com/openai/v1", model: "", utilityModel: "" };
  const kept = keyPatch({ ...setup("", "other-model"), provider: "groq" }, savedGroq);
  assert.equal("customApiKey" in kept.patch.text, false, "omitted means keep");
  assert.equal(
    savedAiFrom({ config: { text: { provider: "custom", customBaseUrl: "https://api.groq.com/openai/v1", customModel: "llama-big", hasCustomApiKey: true } } }).baseUrl,
    "https://api.groq.com/openai/v1",
  );
});

test("a pasted key moves the pick only away from a provider whose keys say whose they are", () => {
  assert.equal(keySwitch("openai", "sk-or-v1-abcdef0123456789abcdef"), "openrouter");
  assert.equal(keySwitch("openrouter", "sk-proj-abcdefghijklmnop0123"), "openai");
  assert.equal(keySwitch("openai", "gsk_abcdefghijklmnop0123"), "groq");
  assert.equal(keySwitch("openai", "sk-proj-abcdefghijklmnop0123"), null);
  assert.equal(keySwitch("deepseek", "sk-abcdefghijklmnopqrstu"), null, "a DeepSeek key looks like OpenAI's: the pick stands");
  assert.equal(keySwitch("other", "sk-or-v1-abcdef0123456789abcdef"), null);
});

test("each named provider reads back from its own address", () => {
  for (const provider of KEY_PROVIDERS.filter((entry) => entry.baseUrl)) assert.equal(providerForUrl(provider.baseUrl), provider.id, provider.id);
  assert.equal(providerForUrl("https://us.api.openai.com/v1"), "openai");
  assert.equal(providerForUrl("https://llm.example.com/v1"), "other");
  assert.equal(KEY_PROVIDERS.at(-1).id, "other");
});

// The same providers as the server's own setup wizard, at the same
// addresses: a host the server's wizard names is one the app names too.
test("the door names the server wizard's providers", { skip: !fs.existsSync(path.join(serverDir, "src", "lib", "setup", "discovery-logic.ts")) }, () => {
  const logic = fs.readFileSync(path.join(serverDir, "src", "lib", "setup", "discovery-logic.ts"), "utf8");
  const named = [...logic.matchAll(/id: "(\w+)",\s*label: "[^"]+",\s*baseUrl: "([^"]*)"/g)].map(([, id, baseUrl]) => ({ id, baseUrl }));
  assert.ok(named.length >= 3, "the server's list was read");
  for (const { id, baseUrl } of named) {
    const mine = KEY_PROVIDERS.find((entry) => entry.id === id);
    assert.ok(mine, id);
    assert.equal(mine.baseUrl, baseUrl, id);
  }
});

test("the saved state is read from the masked settings", () => {
  assert.deepEqual(
    savedAiFrom(openAiConfig({ customModel: "gpt-5.1", utilityModel: "gpt-5-mini", hasCustomApiKey: true })),
    { keySaved: true, baseUrl: "https://api.openai.com/v1", model: "gpt-5.1", utilityModel: "gpt-5-mini" },
  );
  assert.deepEqual(savedAiFrom(openAiConfig({ hasCustomApiKey: false })), NO_SAVED_AI);
  assert.deepEqual(savedAiFrom(null), NO_SAVED_AI);
  assert.deepEqual(savedAiFrom({}), NO_SAVED_AI);
});

test("a server on this computer is the local door's, and a lookalike is not OpenAI", () => {
  const local = { config: { text: { provider: "custom", customBaseUrl: "http://127.0.0.1:8001/v1", hasCustomApiKey: true } } };
  assert.deepEqual(savedAiFrom(local), NO_SAVED_AI);
  const lan = { config: { text: { provider: "custom", customBaseUrl: "http://192.168.1.20:8080/v1", hasCustomApiKey: true } } };
  assert.deepEqual(savedAiFrom(lan), NO_SAVED_AI);
  const lookalike = openAiConfig({ customBaseUrl: "https://api.openai.com.evil.example/v1", hasCustomApiKey: true });
  assert.equal(savedAiFrom(lookalike).keySaved, true, "a key at a hosted address is a key");
  assert.equal(providerForUrl(savedAiFrom(lookalike).baseUrl), "other", "but not OpenAI's");
  const human = { config: { text: { provider: "none", customBaseUrl: "https://api.openai.com/v1", hasCustomApiKey: true } } };
  assert.deepEqual(savedAiFrom(human), NO_SAVED_AI);
});

test("an agent the device already has narrates every campaign, and no key is ever sent", () => {
  const built = harnessPatch({
    choice: "harness",
    apiKey: "",
    model: "",
    utilityModel: "",
    harness: { id: "claude", model: " sonnet ", utilityModel: "haiku" },
  });
  assert.deepEqual(built.patch, {
    harness: { id: "claude", model: "sonnet", utilityModel: "haiku", speed: "", utilitySpeed: "" },
    text: { provider: "harness" },
  });
  assert.ok(!JSON.stringify(built.patch).includes("ApiKey"), "the agent's own sign-in is used, nothing else");
  // Pi, the fifth program the server drives (server PR 983), is saved like the others.
  assert.equal(
    harnessPatch({ choice: "harness", apiKey: "", model: "", utilityModel: "", harness: { id: "pi", model: "anthropic/claude-opus-5", utilityModel: "" } }).patch.harness.id,
    "pi",
  );
  // The Antigravity CLI, the sixth (server PR 1041), likewise.
  assert.equal(
    harnessPatch({ choice: "harness", apiKey: "", model: "", utilityModel: "", harness: { id: "antigravity", model: "gemini-3-pro", utilityModel: "" } }).patch.harness.id,
    "antigravity",
  );
  assert.deepEqual(harnessPatch({ choice: "harness", apiKey: "", model: "", utilityModel: "" }), { error: "Choose a program first." });
  assert.deepEqual(
    harnessPatch({ choice: "harness", apiKey: "", model: "", utilityModel: "", harness: { id: "bash", model: "", utilityModel: "" } }),
    { error: "Choose a program first." },
  );
});

test("a device narrating with an agent is read back as that agent, not as a key", () => {
  const saved = savedAiFrom({
    config: { text: { provider: "harness" }, harness: { id: "opencode", model: "llama/qwen3.6-35b", utilityModel: "" } },
  });
  assert.equal(saved.harnessId, "opencode");
  assert.equal(saved.model, "llama/qwen3.6-35b");
  assert.equal(saved.keySaved, false);
  assert.deepEqual(savedAiFrom({ config: { text: { provider: "harness" }, harness: { id: "" } } }), NO_SAVED_AI);
});

// The server asks OpenAI for Fast for any named model, at the premium price,
// so each role's switch is its own: Fast for the storyteller does not bill
// every summary at it too.
test("Fast is asked for only where the door's switch for that role is on (server issue 255)", () => {
  const plain = keyPatch(setup("sk-1", "gpt-6-sol"), NO_SAVED_AI);
  assert.equal(plain.patch.text.speed, "", "the provider default unless chosen");
  assert.equal(plain.patch.text.utilitySpeed, "");
  const fast = keyPatch({ ...setup("sk-1", "gpt-6-sol", "gpt-5.6-mini"), fast: true }, NO_SAVED_AI);
  assert.equal(fast.patch.text.speed, "fast");
  assert.equal(fast.patch.text.utilitySpeed, "", "the utility model was not chosen for Fast");
  const both = keyPatch({ ...setup("sk-1", "gpt-6-sol", "gpt-5.6-mini"), fast: true, utilityFast: true }, NO_SAVED_AI);
  assert.equal(both.patch.text.utilitySpeed, "fast");
  const utilityOnly = keyPatch({ ...setup("sk-1", "gpt-6-sol", "gpt-5.6-mini"), utilityFast: true }, NO_SAVED_AI);
  assert.deepEqual([utilityOnly.patch.text.speed, utilityOnly.patch.text.utilitySpeed], ["", "fast"]);
  const agent = harnessPatch({ choice: "harness", apiKey: "", model: "", utilityModel: "", fast: true, harness: { id: "codex", model: "gpt-6-sol", utilityModel: "" } });
  assert.equal(agent.patch.harness.speed, "fast");
  assert.equal(agent.patch.harness.utilitySpeed, "fast");
  const notTrue = harnessPatch({ choice: "harness", apiKey: "", model: "", utilityModel: "", fast: "yes", harness: { id: "claude", model: "opus", utilityModel: "" } });
  assert.equal(notTrue.patch.harness.speed, "", "only a real true turns it on");
});

test("the saved Fast choice is read back for the key and for an agent", () => {
  assert.equal(savedAiFrom(openAiConfig({ customModel: "gpt-6-sol", hasCustomApiKey: true, speed: "fast" })).fast, true);
  assert.equal(savedAiFrom(openAiConfig({ customModel: "gpt-6-sol", hasCustomApiKey: true, speed: "" })).fast, undefined);
  const roles = savedAiFrom(openAiConfig({ customModel: "gpt-6-sol", hasCustomApiKey: true, speed: "", utilitySpeed: "fast" }));
  assert.deepEqual([roles.fast, roles.utilityFast], [undefined, true]);
  const agent = savedAiFrom({ config: { text: { provider: "harness" }, harness: { id: "claude", model: "opus", utilityModel: "", speed: "fast" } } });
  assert.equal(agent.fast, true);
});

// The models each program listed when the server probed it (server
// src/lib/harness/adapters): Claude Code marks Fast per model in its
// initialize answer, Codex in its service tiers.
const codexModels = [{ id: "gpt-6-sol", fast: true }, { id: "gpt-5.4", fast: false }];
const claudeModels = [{ id: "opus", fast: true }, { id: "sonnet", fast: false }, { id: "haiku" }];

test("an agent runs Fast where Claude Code or Codex lists the tier for the model", () => {
  assert.equal(harnessFastModel("codex", "gpt-6-sol", codexModels), true);
  assert.equal(harnessFastModel("codex", "gpt-5.4", codexModels), false);
  assert.equal(harnessFastModel("codex", "", codexModels), false, "the program's own default is not known to have it");
  assert.equal(harnessFastModel("claude", "opus", claudeModels), true);
  assert.equal(harnessFastModel("claude", "sonnet", claudeModels), false);
  assert.equal(harnessFastModel("claude", "claude-opus-5", claudeModels), false, "a saved model this sign-in does not list");
  assert.equal(harnessFastModel("claude", "opus", []), false, "a Claude Code that listed nothing offers nothing");
  assert.equal(harnessFastModel("opencode", "gpt-6-sol", codexModels), false);
  assert.equal(harnessFastModel("grok", "grok-5", []), false);
});

// The door offers Fast by these rules; the device's server decides by its
// own before every call. The two must agree, or the door offers a Fast the
// server never asks for (or hides one it would). On OpenAI's API the server
// offers it for any named model; which have the tier is not read from names.
test("the door's Fast models are the server's", { skip: !fs.existsSync(serverSpeedTier) }, async () => {
  const server = await import(pathToFileURL(serverSpeedTier).href);
  const names = [
    "gpt-6-sol", "GPT-6-Luna", "gpt-6-astra", "gpt-6.1-sol", "gpt-5.6", "gpt-5.6-mini", "gpt-5.5", "gpt-5.1",
    "gpt-4o", "ft:gpt-6-sol:org", "gpt-6", "o4-mini", "", "  ", "  gpt-6-sol  ",
  ];
  for (const name of names) {
    assert.equal(openAiFastModel(name), server.apiSpeedEligibility(enT, { endpointKind: "openai", model: name }).ok, `OpenAI: ${JSON.stringify(name)}`);
  }
  for (const [harnessId, models] of [["claude", claudeModels], ["codex", codexModels], ["opencode", codexModels], ["grok", []]]) {
    for (const model of ["opus", "sonnet", "haiku", "claude-opus-5", "gpt-6-sol", "gpt-5.4", ""]) {
      assert.equal(
        harnessFastModel(harnessId, model, models),
        server.agentSpeedEligibility(enT, { harnessId, model, models }).ok,
        `${harnessId}: ${JSON.stringify(model)}`,
      );
    }
  }
  // Since server 0.38.0 the admin's note is a translated line of the speed
  // field (src/app/admin/SpeedField.tsx), no longer a constant beside the rules.
  const field = path.join(path.dirname(path.dirname(serverSpeedTier)), "app", "admin", "SpeedField.tsx");
  const said = server.FAST_COST_NOTE ?? (fs.existsSync(field) && fs.readFileSync(field, "utf8").includes(`t(${JSON.stringify(FAST_COST_NOTE)})`) ? FAST_COST_NOTE : null);
  assert.equal(FAST_COST_NOTE, said, "the price is said in the same words");
});

// ---- the picture and transcription models, from the key's own list ----

// The device world's server as the door sees it: the masked settings, every
// PATCH, and the model listings it answers (POST /api/admin/models), each
// with the `recommended` the server's registry gives.
function fakeWorld({ settings = null, recommended = {}, refuse = [] } = {}) {
  const patches = [];
  const asked = [];
  return {
    patches,
    asked,
    world: {
      settings: async () => settings,
      patch: async (patch) => {
        patches.push(patch);
      },
      post: async (path, body) => {
        asked.push({ path, body });
        if (refuse.includes(body.role)) throw new Error("This world's server does not know that role.");
        return { reachable: true, models: [], recommended: recommended[body.role] ?? "" };
      },
    },
  };
}

test("the door saves the picture and transcription models the key's list recommends", async () => {
  const fake = fakeWorld({ recommended: { image: "listed-painter", dictation: "listed-ears" } });
  const saved = await saveKeyDoor(setup("sk-1", "my-storyteller"), fake.world);
  assert.deepEqual(saved, { notice: "" });
  assert.equal(fake.patches[0].text.customModel, "my-storyteller", "the key and the storyteller first");
  assert.deepEqual(fake.patches[1], { images: { openaiModel: "listed-painter" }, speech: { sttOpenaiModel: "listed-ears" } });
  // Listed after the key is saved, on the device world's own route, for the
  // key the world now holds (no key travels in the listing).
  assert.deepEqual(fake.asked, [
    { path: MEDIA_MODELS_PATH, body: { action: "list", role: "image", provider: "images" } },
    { path: MEDIA_MODELS_PATH, body: { action: "list", role: "dictation", provider: "speech", baseUrl: "https://api.openai.com/v1" } },
  ]);
});

test("a picture or transcription model the device already saved is kept", async () => {
  const settings = {
    config: {
      text: { provider: "custom", customBaseUrl: "https://api.openai.com/v1", customModel: "old", hasCustomApiKey: true },
      images: { openaiModel: "chosen-painter" },
      speech: { sttOpenaiModel: "" },
    },
  };
  assert.deepEqual(savedMediaModels(settings), { pictures: "chosen-painter", dictation: "" });
  const fake = fakeWorld({ settings, recommended: { image: "listed-painter", dictation: "listed-ears" } });
  const saved = await saveKeyDoor(setup("", "my-storyteller"), fake.world);
  assert.deepEqual(saved, { notice: "" });
  assert.deepEqual(fake.patches[1], { speech: { sttOpenaiModel: "listed-ears" } }, "only the blank one is filled");
  assert.ok(!fake.asked.some((request) => request.body.role === "image"), "a saved pick is not listed again");
});

test("with no obvious pick the field stays blank and the player is told where to pick", async () => {
  const fake = fakeWorld({ recommended: { dictation: "listed-ears" } });
  const saved = await saveKeyDoor(setup("sk-1", "my-storyteller"), fake.world);
  assert.deepEqual(fake.patches[1], { speech: { sttOpenaiModel: "listed-ears" } });
  assert.match(saved.notice, /Admin > Image generation/);
  assert.doesNotMatch(saved.notice, /Admin > Speech/);
  // A listing the world's server refuses (one older than the speech role)
  // leaves that model blank too, and the key stays saved.
  const older = fakeWorld({ recommended: { image: "listed-painter" }, refuse: ["dictation"] });
  const kept = await saveKeyDoor(setup("sk-1", "my-storyteller"), older.world);
  assert.deepEqual(older.patches[1], { images: { openaiModel: "listed-painter" } });
  assert.match(kept.notice, /OpenAI transcription in Admin > Speech/);
  const none = fakeWorld();
  const both = await saveKeyDoor(setup("sk-1", "my-storyteller"), none.world);
  assert.equal(none.patches.length, 1, "nothing to write when nothing was picked");
  assert.match(both.notice, /picture or transcription model/);
  assert.equal(mediaNotice([]), "");
});

test("a refused save writes nothing", async () => {
  const fake = fakeWorld({ recommended: { image: "listed-painter" } });
  assert.deepEqual(await saveKeyDoor(setup("", "my-storyteller"), fake.world), { error: "Enter the API key." });
  assert.deepEqual(await saveKeyDoor(setup("sk-1", ""), fake.world), { error: "Choose the Game Master model from the ones your key lists." });
  assert.equal(fake.patches.length, 0);
  assert.equal(fake.asked.length, 0);
});

test("the storyteller models are the key's own, from the world's setup listing", () => {
  assert.equal(STORY_MODELS_PATH, "/api/admin/setup");
  assert.deepEqual(storyModelsRequest(" sk-typed "), { action: "models", baseUrl: "https://api.openai.com/v1", apiKey: "sk-typed" });
  assert.deepEqual(storyModelsRequest("", "https://api.groq.com/openai/v1"), { action: "models", baseUrl: "https://api.groq.com/openai/v1", apiKey: "" });
  assert.deepEqual(
    storyModelsFrom({ ok: true, models: [{ id: "model-a", label: "Model A" }, { id: "model-b" }, { id: "" }, { label: "no id" }], recommended: "model-b" }),
    { ok: true, models: [{ id: "model-a", label: "Model A" }, { id: "model-b", label: "model-b" }], recommended: "model-b" },
  );
  assert.equal(storyModelsFrom({ ok: true, models: [{ id: "model-a" }], recommended: "not-listed" }).recommended, "", "only a listed model is recommended");
  assert.deepEqual(storyModelsFrom({ ok: false, error: "api.openai.com turned the key down." }), { ok: false, error: "api.openai.com turned the key down." });
  assert.equal(storyModelsFrom(null).ok, false);
});

// The listings the door asks for are ones the server answers: the request
// shapes are held to the server's own route schemas.
test("the door's listings match the server's routes", { skip: !fs.existsSync(path.join(serverDir, "src", "app", "api", "admin", "models", "route.ts")) }, () => {
  const models = fs.readFileSync(path.join(serverDir, "src", "app", "api", "admin", "models", "route.ts"), "utf8");
  assert.match(models, /role: z\.enum\(\[[^\]]*"image"[^\]]*"dictation"/);
  assert.match(models, /provider: z\.enum\(\[[^\]]*"images"[^\]]*"speech"/);
  const setupRoute = fs.readFileSync(path.join(serverDir, "src", "app", "api", "admin", "setup", "route.ts"), "utf8");
  assert.match(setupRoute, /action: z\.literal\("models"\)/);
  assert.match(setupRoute, /baseUrl: z\.string\(\)/);
});

// Story AI opens on what the device world plays with now (audit C03), in a
// player's words, read from the same masked settings.
test("the current setup is said in a player's words", async () => {
  const { currentAiSummary } = await import("../dist/shared/ai-setup.js");
  assert.equal(currentAiSummary(null), null);
  const openai = currentAiSummary({
    config: {
      text: { provider: "custom", customBaseUrl: "https://api.openai.com/v1", customModel: "gpt-5.4" },
      images: { defaultBackend: "openai" },
      speech: { ttsProvider: "openai" },
    },
  });
  assert.equal(openai.story, "OpenAI tells the story (gpt-5.4), on your key.");
  assert.equal(openai.pictures, "OpenAI paints the pictures, on your key.");
  assert.equal(openai.narration, "OpenAI's voices read the story aloud.");
  const agent = currentAiSummary({ config: { text: { provider: "harness" }, harness: { id: "codex" }, images: { defaultBackend: "harness" } } });
  assert.equal(agent.story, "Codex tells the story, on its own sign-in.");
  assert.equal(agent.pictures, "Codex paints the pictures.");
  const human = currentAiSummary({ config: { text: { provider: "none" }, images: {}, speech: { ttsProvider: "off" } } });
  assert.match(human.story, /no AI tells the story/);
  assert.match(human.pictures, /placeholders/);
  assert.equal(human.narration, "The story is read on screen.");
  const local = currentAiSummary({ config: { text: { provider: "custom", customBaseUrl: "http://127.0.0.1:8001/v1", customModel: "qwen" } } });
  assert.equal(local.story, "A model on this computer tells the story (qwen).");
});

// The OpenAI door can read the story aloud on the same key: only when the
// player ticks it, with the narration model from the key's own list.
test("narration on the key is asked for only when ticked", async () => {
  const run = async (narrate, recommended) => {
    const patches = [];
    const asked = [];
    const world = {
      settings: async () => ({ config: { text: {}, images: {}, speech: {} } }),
      patch: async (patch) => void patches.push(patch),
      post: async (pathname, body) => {
        asked.push(body);
        return { recommended: body.role === "narration" ? recommended : "" };
      },
    };
    const saved = await saveKeyDoor({ ...setup("sk-1", "teller"), narrate }, world);
    return { saved, patches, asked };
  };
  const off = await run(false, "voice-1");
  assert.ok(!off.asked.some((body) => body.role === "narration"), "unticked, narration is not listed");
  const on = await run(true, "voice-1");
  assert.deepEqual(on.patches.at(-1), { speech: { ttsProvider: "openai", ttsBaseUrl: "", ttsModel: "voice-1", ttsVoice: "" } });
  const unpicked = await run(true, "");
  assert.match(unpicked.saved.notice, /Narration in Admin > Speech/);
  assert.ok(!unpicked.patches.some((patch) => patch.speech?.ttsProvider), "nothing is switched on without a model");
});

test("the picture offer says when the storyteller and the pictures share one dedicated card", async () => {
  // Server issue 1403: both models on one card are moved in and out of its
  // memory for each other, and the player is told before the download.
  const { sharedCardNote } = await import("../dist/shared/ai-setup.js");
  const card = sharedCardNote({ gpuName: "NVIDIA GeForce RTX 3070 Ti", vramGb: 8, unifiedMemory: false });
  assert.match(card, /^The storyteller and the pictures share one graphics card here \(NVIDIA GeForce RTX 3070 Ti, 8 GB\)\./);
  assert.match(card, /turns and pictures are slower\./);
  assert.match(sharedCardNote({ gpuName: "", vramGb: 12, unifiedMemory: false }), /one graphics card here \(12 GB\)\./);
  assert.equal(sharedCardNote({ gpuName: "Apple Silicon", vramGb: 64, unifiedMemory: true }), "", "one pool of memory holds both");
  assert.equal(sharedCardNote({ gpuName: "", vramGb: 0, unifiedMemory: false }), "", "no graphics card found");
  // The shell's translator is handed the whole sentence and its fields.
  const seen = [];
  sharedCardNote({ gpuName: "RTX 4080", vramGb: 16, unifiedMemory: false }, (key, values) => (seen.push([key, values]), key));
  assert.deepEqual(seen[0][1], { gpu: "RTX 4080", size: 16 });
  assert.ok(seen[0][0].includes("{gpu}") && seen[0][0].includes("{size}"));
});

test("the local door says what this computer runs: the installer's pick, an install, or why not", async () => {
  const { localAiFit } = await import("../dist/shared/ai-setup.js");
  const tier = (over) => ({ id: "t", label: "Story model", detail: "Qwen3.6-35B-A3B at Q4: the sweet spot.", sizeGb: 22.2, needsGb: 28, fits: false, recommended: false, installed: false, ...over });
  const card16 = { gpuName: "AMD BC-250", vramGb: 16, ramGb: 16, unifiedMemory: false };
  const gptOss = tier({ id: "gpt-oss-20b", label: "Story model for 16 GB", detail: "gpt-oss-20b: OpenAI's open model, the smallest that plays the full rules.", sizeGb: 12.1, needsGb: 16, fits: true, recommended: true });
  assert.deepEqual(localAiFit(card16, [tier({}), gptOss]), {
    tag: "fits this computer",
    desc: "Free and private: this computer runs gpt-oss-20b, a 12.1 GB download the app sets up for you.",
  });
  const installed = localAiFit(card16, [gptOss, tier({ installed: true })]);
  assert.equal(installed.tag, "installed");
  assert.match(installed.desc, /^Qwen3\.6-35B-A3B is installed/);
  const small = localAiFit({ gpuName: "GTX 1660", vramGb: 6, ramGb: 16, unifiedMemory: false }, [tier({}), { ...gptOss, fits: false, recommended: false }]);
  assert.equal(small.tag, "");
  assert.match(small.desc, /at least 16 GB of graphics memory, and GTX 1660 has 6 GB of graphics memory/);
  assert.match(localAiFit({ gpuName: "", vramGb: 0, ramGb: 16, unifiedMemory: true }, []).desc, /this computer has 16 GB of unified memory/);
});
