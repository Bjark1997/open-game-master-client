// The API key door of Story AI, shared by both shells: a key for OpenAI or
// any provider that speaks OpenAI's API (OpenRouter, Groq, DeepSeek and the
// rest, or an address the player types). The key belongs to the
// device: it is saved once in the device world's admin settings, where every
// campaign on the device follows it (the server applies that on a device
// world), so neither shell ever writes a key into a campaign. No model is
// named here: each one is picked from what the key lists, as the server
// itself names none (server PR 298).
import { formatCopy } from "./format-copy.js";
import type { AiModelsResult, AiSetup, HardwareInfo, LocalAiTier, SavedAi } from "./types";

export const OPENAI_BASE_URL = "https://api.openai.com/v1";

// The providers the key door names, as the server's own setup wizard names
// them (src/lib/setup/discovery-logic.ts KEY_PROVIDERS there;
// tests/ai-setup.test.mjs holds the two lists together). Each is reached on
// the OpenAI-compatible API it publishes, at a fixed address; "other" is any
// provider not on the list, at an address the player types, and stays last.
// Only OpenAI's key also paints, reads aloud and runs the Fast tier.
export type KeyProviderId = "openai" | "openrouter" | "groq" | "deepseek" | "mistral" | "xai" | "together" | "other";

export interface KeyProvider {
  id: KeyProviderId;
  label: string;
  baseUrl: string;
  keyUrl: string;
  keyPlaceholder: string;
  // How this provider's keys begin, where they say whose they are (keySwitch).
  keyPattern?: RegExp;
}

const OTHER_PROVIDER: KeyProvider = { id: "other", label: "Another provider", baseUrl: "", keyUrl: "", keyPlaceholder: "" };

export const KEY_PROVIDERS: readonly KeyProvider[] = [
  { id: "openai", label: "OpenAI", baseUrl: OPENAI_BASE_URL, keyUrl: "https://platform.openai.com/api-keys", keyPlaceholder: "sk-...", keyPattern: /^sk-(?!or-)(proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}/ },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", keyUrl: "https://openrouter.ai/keys", keyPlaceholder: "sk-or-...", keyPattern: /^sk-or-/i },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", keyUrl: "https://console.groq.com/keys", keyPlaceholder: "gsk_...", keyPattern: /^gsk_[A-Za-z0-9]{16,}/ },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", keyUrl: "https://platform.deepseek.com/api_keys", keyPlaceholder: "sk-..." },
  { id: "mistral", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyUrl: "https://console.mistral.ai/api-keys", keyPlaceholder: "" },
  { id: "xai", label: "xAI", baseUrl: "https://api.x.ai/v1", keyUrl: "https://console.x.ai", keyPlaceholder: "xai-...", keyPattern: /^xai-[A-Za-z0-9]{16,}/ },
  { id: "together", label: "Together AI", baseUrl: "https://api.together.xyz/v1", keyUrl: "https://api.together.ai/settings/api-keys", keyPlaceholder: "" },
  OTHER_PROVIDER,
];

export function keyProvider(id: string): KeyProvider {
  return KEY_PROVIDERS.find((provider) => provider.id === id) ?? OTHER_PROVIDER;
}

// An address the way the server stores one (its normalizeBaseUrl): scheme,
// host, port and a version segment. People paste a bare host, a /v1 base or
// the whole /chat/completions endpoint, and all three mean the same server.
export function normalizeBaseUrl(input: string): string {
  let text = input.trim();
  if (!text) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  text = text.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "").replace(/\/models$/i, "").replace(/\/+$/, "");
  return /\/v\d+$/.test(text) ? text : `${text}/v1`;
}

function hostnameOf(url: unknown): string {
  try {
    return typeof url === "string" && url.trim() ? new URL(normalizeBaseUrl(url)).hostname.toLowerCase() : "";
  } catch {
    return "";
  }
}

// A server on this computer or the home network: the local door's, never a
// provider's key.
function isLocalHost(url: unknown): boolean {
  const host = hostnameOf(url);
  return (
    !host ||
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".lan") ||
    host === "host.docker.internal" ||
    /^(127|10)\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

// Which named provider a saved address belongs to: its API host without the
// "api." in front, so api.openai.com and a regional us.api.openai.com both
// read as OpenAI and api.openai.com.evil.example does not.
export function providerForUrl(url: unknown): KeyProviderId {
  const host = hostnameOf(url);
  const known = KEY_PROVIDERS.find((provider) => {
    const domain = hostnameOf(provider.baseUrl).replace(/^api\./, "");
    return domain && (host === domain || host.endsWith(`.${domain}`));
  });
  return known?.id ?? "other";
}

// A pasted key often says whose it is; the provider it moves the form to, or
// null to stay. Only a pick whose keys can be told apart is overruled: an
// "sk-" key under DeepSeek or Another provider is theirs to know.
export function keySwitch(current: KeyProviderId, key: string): KeyProviderId | null {
  if (!keyProvider(current).keyPattern) return null;
  const text = key.trim();
  const guess = KEY_PROVIDERS.find((provider) => provider.keyPattern?.test(text))?.id ?? null;
  return guess && guess !== current ? guess : null;
}

// Whether a saved key may be kept for this address: only for the host it was
// saved for, so switching provider never sends one provider's key to another.
export function sameKeyHost(a: unknown, b: unknown): boolean {
  const first = hostnameOf(a);
  return Boolean(first) && first === hostnameOf(b);
}

// The least graphics memory the desktop's local storyteller is offered on: a
// 16 GB card, or a unified pool whose GPU share reaches it (a 24 GB Mac).
// Below it no model plays the full rules well enough, so the app offers none
// rather than one that fumbles the table. The server's docs state the same
// minimum (docs/text-backends.md).
export const LOCAL_AI_MINIMUM_GB = 16;
// Every setup's needs, the local storyteller's with the machines it was
// measured on, on the site's guide.
export const REQUIREMENTS_URL = "https://opengamemaster.com/guide/start/system-requirements/";

export const NO_SAVED_AI: SavedAi = { keySaved: false, model: "", utilityModel: "" };

// The model a tier installs, as its catalog line names it ("gpt-oss-20b:
// ...", "Qwen3.6-35B-A3B at Q4: ...").
function tierModel(tier: LocalAiTier): string {
  return tier.detail.split(/:| at /)[0]?.trim() || tier.label;
}

// What Story AI's "A model on this computer" door says once the hardware
// scan answers, so the guided setup tells a 16 GB card it can run a
// storyteller (and a smaller machine why it cannot) before anything is
// opened. The pick is the installer's own recommendation.
export function localAiFit(hardware: HardwareInfo, tiers: LocalAiTier[], format = formatCopy): { tag: string; desc: string } {
  const installed = tiers.find((tier) => tier.installed);
  if (installed) return { tag: "installed", desc: format("{model} is installed on this computer: free and private.", { model: tierModel(installed) }) };
  const pick = tiers.find((tier) => tier.recommended) ?? tiers.find((tier) => tier.fits);
  if (pick) {
    return { tag: "fits this computer", desc: format("Free and private: this computer runs {model}, a {size} GB download the app sets up for you.", { model: tierModel(pick), size: pick.sizeGb }) };
  }
  const gpu = hardware.gpuName || format("this computer", {});
  const memory = hardware.unifiedMemory ? format("{size} GB of unified memory", { size: hardware.ramGb }) : format("{size} GB of graphics memory", { size: hardware.vramGb });
  return {
    tag: "",
    desc: format("Needs at least {min} GB of graphics memory, and {gpu} has {memory}. An API key, an agent or a person tells the story here instead.", { min: LOCAL_AI_MINIMUM_GB, gpu, memory }),
  };
}

// Said where the app offers to paint on the graphics card its storyteller
// already runs on (server issue 1403). A storyteller is sized to fill its
// card, so the picture model does not fit beside it and each is moved out of
// the card's memory for the other: the player is told turns and pictures are
// slower for it before the download, and what the server does about it (its
// src/lib/comfy-beside-storyteller.ts). A machine with one pool of memory
// for both holds them together, and is told nothing.
export function sharedCardNote(hardware: Pick<HardwareInfo, "gpuName" | "vramGb" | "unifiedMemory">, format = formatCopy): string {
  if (hardware.unifiedMemory || hardware.vramGb <= 0) return "";
  const rest =
    "If its memory cannot hold both models at once, each is moved out to make room for the other, and turns and pictures are slower. A picture waits for the storyteller, and a turn that starts while one is being painted stops it; it is painted again after the turn.";
  return hardware.gpuName
    ? format(`The storyteller and the pictures share one graphics card here ({gpu}, {size} GB). ${rest}`, { gpu: hardware.gpuName, size: hardware.vramGb })
    : format(`The storyteller and the pictures share one graphics card here ({size} GB). ${rest}`, { size: hardware.vramGb });
}

// Processing speed (server issue 255): Fast is offered for any model named
// on OpenAI's API, as the server's src/lib/speed-tier.ts offers it. Which
// models have the tier is not read from the name; OpenAI's reply says what
// ran. tests/ai-setup.test.mjs holds this to the server's answer.
export function openAiFastModel(model: string): boolean {
  return Boolean(model.trim());
}

// Whether an agent program runs this model at Fast: Claude Code and Codex
// each say per model in the list the server probed from them (Claude Code's
// supportsFastMode, Codex's service tiers), as the server's
// agentSpeedEligibility reads it.
export function harnessFastModel(id: string, model: string, models: ReadonlyArray<{ id: string; fast?: boolean }>): boolean {
  if (id !== "claude" && id !== "codex") return false;
  return Boolean(model.trim()) && models.some((entry) => entry.id === model && entry.fast === true);
}

// Said before Fast is chosen, as the admin panel says it.
export const FAST_COST_NOTE =
  "Fast answers sooner for about twice the price per token (2x to 2.5x of a Codex or Claude plan's usage, paid from usage credits on Claude). It applies to every campaign this setting serves.";

export function isOpenAi(baseUrl: unknown): boolean {
  return typeof baseUrl === "string" && Boolean(baseUrl.trim()) && providerForUrl(baseUrl) === "openai";
}

const AGENT_NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", opencode: "opencode", grok: "Grok Build", pi: "Pi", antigravity: "Antigravity CLI" };

function hostOf(url: unknown): string {
  try {
    return typeof url === "string" ? new URL(url).host : "";
  } catch {
    return "";
  }
}

// What the device world plays with now, in a player's words: who tells the
// story, what paints, what reads it aloud ("narration" is only ever the
// reading aloud, as in the server's own Help). Shown before any change is offered, so
// Story AI starts from what is set rather than a blank question.
export function currentAiSummary(body: unknown): SavedAi["summary"] | null {
  const config = (body as {
    config?: {
      text?: Record<string, unknown>;
      harness?: Record<string, unknown>;
      images?: Record<string, unknown>;
      speech?: Record<string, unknown>;
    };
  } | null)?.config;
  if (!config?.text) return null;
  const text = config.text;
  const model = typeof text.customModel === "string" ? text.customModel : "";
  const agent = typeof config.harness?.id === "string" ? AGENT_NAMES[config.harness.id] ?? config.harness.id : "";
  const story =
    text.provider === "none"
      ? "A person runs every table; no AI tells the story."
      : text.provider === "harness" && agent
        ? `${agent} tells the story, on its own sign-in.`
        : text.provider === "custom" && isOpenAi(text.customBaseUrl)
          ? `OpenAI tells the story${model ? ` (${model})` : ""}, on your key.`
          : text.provider === "custom"
            ? /127\.0\.0\.1|localhost/.test(String(text.customBaseUrl ?? ""))
              ? `A model on this computer tells the story${model ? ` (${model})` : ""}.`
              : `${model || "A model"} at ${hostOf(text.customBaseUrl) || "another server"} tells the story.`
            : text.provider === "local"
              ? `Ollama on this computer tells the story${typeof text.localTextModel === "string" && text.localTextModel ? ` (${text.localTextModel})` : ""}.`
              : "Not chosen yet.";
  const backend = config.images?.defaultBackend;
  const pictures =
    backend === "comfyui"
      ? "ComfyUI on this computer paints the pictures."
      : backend === "openai"
        ? "OpenAI paints the pictures, on your key."
        : backend === "harness"
          ? `${agent || "The agent"} paints the pictures.`
          : "Painted placeholders until something can paint.";
  const tts = config.speech?.ttsProvider;
  const narration =
    tts === "openai"
      ? "OpenAI's voices read the story aloud."
      : tts === "kokoro"
        ? "Kokoro reads the story aloud."
        : tts === "off"
          ? "The story is read on screen."
          : "Read aloud when a speech engine is found here.";
  return { story, pictures, narration };
}

export function savedAiFrom(body: unknown): SavedAi {
  const config = (body as { config?: { text?: Record<string, unknown>; harness?: Record<string, unknown> } } | null)
    ?.config;
  const text = config?.text;
  if (text?.provider === "harness" && typeof config?.harness?.id === "string" && config.harness.id) {
    return {
      ...NO_SAVED_AI,
      harnessId: config.harness.id,
      model: typeof config.harness.model === "string" ? config.harness.model : "",
      utilityModel: typeof config.harness.utilityModel === "string" ? config.harness.utilityModel : "",
      ...(config.harness.speed === "fast" ? { fast: true } : {}),
    };
  }
  // What the device already holds, read from the masked admin settings (the
  // key itself never leaves the server, only whether one is set): a key for
  // a hosted provider. A server on this computer or network is the local
  // door's, not a key's.
  if (!text || text.provider !== "custom" || typeof text.customBaseUrl !== "string" || isLocalHost(text.customBaseUrl)) return NO_SAVED_AI;
  if (text.hasCustomApiKey !== true) return NO_SAVED_AI;
  return {
    keySaved: true,
    baseUrl: text.customBaseUrl,
    model: typeof text.customModel === "string" ? text.customModel : "",
    utilityModel: typeof text.utilityModel === "string" ? text.utilityModel : "",
    ...(text.speed === "fast" ? { fast: true } : {}),
    ...(text.utilitySpeed === "fast" ? { utilityFast: true } : {}),
  };
}

// The admin settings patch for the API key door. The key covers the
// storyteller and the utility model on the provider's address; an OpenAI key
// also paints the pictures and takes dictation. A blank key keeps the one the
// device already holds (the server reads an omitted key as "keep"), but only
// at the address it was saved for, so changing the model never means pasting
// the key again and changing provider always does. The storyteller's model is
// the player's pick from the key's list; a blank utility model follows it.
// Fast is OpenAI's tier, asked for each role only where the player chose it:
// the server sends it for any model on OpenAI's API, at the premium price.
// The picture and transcription models come from the key's own list once the
// key is saved (openAiMediaPatch).
// The address a key door answer points at: the named provider's own, or the
// one typed for Another provider.
export function keyBaseUrl(setup: Pick<AiSetup, "provider" | "baseUrl">): string {
  return normalizeBaseUrl(keyProvider(setup.provider ?? "openai").baseUrl || (setup.baseUrl ?? "").slice(0, 500));
}

export function keyPatch(setup: AiSetup, saved: SavedAi): { patch: object } | { error: string } {
  const baseUrl = keyBaseUrl(setup);
  if (!baseUrl || isLocalHost(baseUrl)) return { error: "Enter your provider's address, as its documentation gives it." };
  const apiKey = setup.apiKey.trim().slice(0, 400);
  const keptKey = saved.keySaved && sameKeyHost(saved.baseUrl, baseUrl);
  if (!apiKey && !keptKey) return { error: "Enter the API key." };
  const model = setup.model.trim().slice(0, 200);
  if (!model) return { error: "Choose the Game Master model from the ones your key lists." };
  const utilityModel = setup.utilityModel.trim().slice(0, 200) || model;
  const openAi = isOpenAi(baseUrl);
  const key = <K extends string>(field: K) => (apiKey ? { [field]: apiKey } : {});
  return {
    patch: {
      text: {
        provider: "custom",
        customBaseUrl: baseUrl,
        customModel: model,
        ...key("customApiKey"),
        utilityProvider: "custom",
        utilityBaseUrl: baseUrl,
        utilityModel,
        ...key("utilityApiKey"),
        speed: openAi && setup.fast === true ? "fast" : "",
        utilitySpeed: openAi && setup.utilityFast === true ? "fast" : "",
      },
      // Another provider's key cannot paint: the pictures stay as they are.
      ...(openAi ? { images: { defaultBackend: "openai", ...key("openaiApiKey") } } : {}),
    },
  };
}

// The device world's admin routes the door asks, as each shell calls them:
// a POST with a JSON body, answered with the parsed reply (a refusal
// throws).
export type AdminPost = (path: string, body: object) => Promise<unknown>;

// The storyteller models a key lists at the provider's address, read by the
// device world's server as its guided setup reads them: only models that can
// narrate, with the catalog's pick as `recommended`. A blank key asks with
// the saved one, which the server lends only to the address it was saved for.
export const STORY_MODELS_PATH = "/api/admin/setup";
export function storyModelsRequest(apiKey: string, baseUrl = OPENAI_BASE_URL): object {
  return { action: "models", baseUrl: normalizeBaseUrl(baseUrl.slice(0, 500)) || OPENAI_BASE_URL, apiKey: apiKey.trim().slice(0, 400) };
}

export function storyModelsFrom(body: unknown): AiModelsResult {
  const reply = body as { ok?: unknown; error?: unknown; models?: unknown; recommended?: unknown } | null;
  if (!reply || reply.ok !== true || !Array.isArray(reply.models)) {
    return { ok: false, error: typeof reply?.error === "string" && reply.error ? reply.error : "Your key's models could not be listed." };
  }
  const models = reply.models
    .map((entry) => entry as { id?: unknown; label?: unknown })
    .filter((entry): entry is { id: string; label?: unknown } => typeof entry.id === "string" && entry.id.trim() !== "")
    .map((entry) => ({ id: entry.id, label: typeof entry.label === "string" && entry.label ? entry.label : entry.id }));
  const recommended = typeof reply.recommended === "string" && models.some((entry) => entry.id === reply.recommended) ? reply.recommended : "";
  return { ok: true, models, recommended };
}

// The picture and transcription models a saved key runs, each from the
// key's own list as the device world's server reads it (POST
// /api/admin/models), whose `recommended` is the one obvious pick or none.
// A model the device already saved is kept. With no obvious pick the field
// stays blank and the role is reported, so the player is told where to pick.
export const MEDIA_MODELS_PATH = "/api/admin/models";
const MEDIA_LISTINGS = [
  { role: "pictures" as const, request: { action: "list", role: "image", provider: "images" } },
  { role: "dictation" as const, request: { action: "list", role: "dictation", provider: "speech", baseUrl: OPENAI_BASE_URL } },
];

// Narration on the same key, asked only when the player ticks it: the model
// from the key's own list (as the server's guided setup lists it), saved as
// the device world's speech. With no obvious pick nothing changes and the
// notice says where to choose.
const NARRATION_LISTING = { action: "list", role: "narration", provider: "speech", baseUrl: OPENAI_BASE_URL };

export async function openAiNarrationPatch(post: AdminPost): Promise<object | null> {
  const listing = (await post(MEDIA_MODELS_PATH, NARRATION_LISTING).catch(() => null)) as { recommended?: unknown } | null;
  const model = typeof listing?.recommended === "string" ? listing.recommended.trim() : "";
  return model ? { speech: { ttsProvider: "openai", ttsBaseUrl: "", ttsModel: model, ttsVoice: "" } } : null;
}

export type MediaModels = { pictures: string; dictation: string };

// What the device already saved, from the masked admin settings.
export function savedMediaModels(body: unknown): MediaModels {
  const config = (body as { config?: { images?: { openaiModel?: unknown }; speech?: { sttOpenaiModel?: unknown } } } | null)?.config;
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  return { pictures: text(config?.images?.openaiModel), dictation: text(config?.speech?.sttOpenaiModel) };
}

export async function openAiMediaPatch(
  saved: MediaModels,
  post: AdminPost,
): Promise<{ patch: object | null; unpicked: Array<keyof MediaModels> }> {
  const picked: Partial<MediaModels> = {};
  const unpicked: Array<keyof MediaModels> = [];
  for (const { role, request } of MEDIA_LISTINGS) {
    if (saved[role]) continue;
    const listing = (await post(MEDIA_MODELS_PATH, request).catch(() => null)) as { recommended?: unknown } | null;
    const recommended = typeof listing?.recommended === "string" ? listing.recommended.trim() : "";
    if (recommended) picked[role] = recommended;
    else unpicked.push(role);
  }
  const patch = {
    ...(picked.pictures ? { images: { openaiModel: picked.pictures } } : {}),
    ...(picked.dictation ? { speech: { sttOpenaiModel: picked.dictation } } : {}),
  };
  return { patch: Object.keys(patch).length ? patch : null, unpicked };
}

// Where the player picks what the key's list did not settle, in the world's
// own admin page (the account menu's Admin).
export function mediaNotice(unpicked: ReadonlyArray<keyof MediaModels>): string {
  const pictures = unpicked.includes("pictures");
  const dictation = unpicked.includes("dictation");
  if (!pictures && !dictation) return "";
  const what = pictures && dictation ? "picture or transcription model" : pictures ? "picture model" : "transcription model";
  const where =
    pictures && dictation
      ? "pick them in Admin > Image generation and under OpenAI transcription in Admin > Speech"
      : pictures
        ? "pick one in Admin > Image generation"
        : "pick one under OpenAI transcription in Admin > Speech";
  const until = [pictures ? "campaigns show placeholder pictures" : "", dictation ? "dictation does not use OpenAI" : ""].filter(Boolean).join(" and ");
  return `Your key is saved. It lists no single obvious ${what}, so ${where} (the account menu's Admin, inside your world). Until then ${until}.`;
}

// The door's whole save, the same in both shells: the key and the
// storyteller, then the picture and transcription models from the key's own
// list. `notice` says what is left to pick ("" when nothing is).
export async function saveKeyDoor(
  setup: AiSetup,
  world: { settings(): Promise<unknown>; patch(patch: object): Promise<void>; post: AdminPost },
): Promise<{ error: string } | { notice: string }> {
  const settings = await world.settings().catch(() => null);
  const built = keyPatch(setup, savedAiFrom(settings));
  if ("error" in built) return { error: built.error };
  await world.patch(built.patch);
  // Pictures, dictation and voices run on OpenAI's key alone.
  if (!isOpenAi(keyBaseUrl(setup))) return { notice: "" };
  const media = await openAiMediaPatch(savedMediaModels(settings), world.post);
  if (media.patch) await world.patch(media.patch);
  let narrationNotice = "";
  if (setup.narrate) {
    const narration = await openAiNarrationPatch(world.post);
    if (narration) await world.patch(narration);
    else narrationNotice = " Your key lists no single obvious voice model, so pick one under Narration in Admin > Speech.";
  }
  return { notice: `${mediaNotice(media.unpicked)}${narrationNotice}`.trim() };
}

// The admin settings patch for "an agent I already have": the device's server
// narrates every campaign with that program on its own sign-in. Pictures are
// left as they are: a local ComfyUI keeps painting, and without one the
// tables play with placeholder art. The program's own image tool is only
// offered after a test picture from the admin page, never from here.
export function harnessPatch(setup: AiSetup): { patch: object } | { error: string } {
  const harness = setup.harness;
  if (!harness || !["claude", "codex", "opencode", "grok", "pi", "antigravity"].includes(harness.id)) {
    return { error: "Choose a program first." };
  }
  const speed = setup.fast === true ? "fast" : "";
  return {
    patch: {
      harness: {
        id: harness.id,
        model: harness.model.trim().slice(0, 200),
        utilityModel: harness.utilityModel.trim().slice(0, 200),
        speed,
        utilitySpeed: speed,
      },
      text: { provider: "harness" },
    },
  };
}
