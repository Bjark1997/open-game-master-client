import { formatShellText, localizeShellComputed, localizeShellPlaceholder, localizeShellText, shellText } from "./shell-language.js";
// Story AI for the device world: what it plays with now, then who narrates
// (no AI, an OpenAI-compatible API key, an agent program, or a local model
// on this machine), the guided local install with its progress, the
// optional image stack, the API key form, and an agent's offer to paint too.
import { backLink, formCard, intro, loadingScreen, show } from "./chrome.js";
import { button, chip, el, icon, shellButton, shellElement, shellInput } from "./dom.js";
import type { IconName } from "./dom.js";
import { renderHome } from "./home.js";
import { playLocal } from "./local.js";
import { renderError } from "./servers.js";
import { isAndroid, state } from "./state.js";
import { renderHarnessPicker } from "./harness-ai.js";
import { speedChoice } from "./speed-choice.js";
import {
  KEY_PROVIDERS,
  LOCAL_AI_MINIMUM_GB,
  REQUIREMENTS_URL,
  keyBaseUrl,
  keyProvider,
  keySwitch,
  localAiFit,
  openAiFastModel,
  providerForUrl,
  sameKeyHost,
  sharedCardNote,
  type KeyProviderId,
} from "../shared/ai-setup.js";
import { speechSummary } from "../shared/speech.js";
import { renderMediaSetup } from "./world-media.js";
import type { AiSetup, HardwareInfo, LocalAiStatus, LocalAiTier, LocalSpeechStatus, SavedAi } from "../shared/types";

// The live progress bar of an install in flight, for the progress events to
// fill; null when nothing is downloading.
export const aiProgress: { current: { fill: HTMLElement; label: HTMLElement } | null } = {
  current: null,
};

function choice(
  iconName: IconName,
  title: string,
  desc: string,
  onClick?: () => void,
  tag = "",
): HTMLButtonElement {
  const btn = el("button", "panel ornate choice");
  btn.type = "button";
  btn.append(chip(iconName));
  const text = el("span", "text");
  const heading = el("span", "title");
  heading.append(localizeShellText(el("span", "", title), title));
  if (tag) heading.append(el("span", "tag", tag));
  text.append(heading, shellElement("span", "desc", desc));
  btn.append(text);
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
}

// What the device world uses now, said before anything is offered (the
// last answer is kept for the session, so a re-render does not flash).
let currentSummary: SavedAi["summary"] | null = null;

function currentCard(summary: SavedAi["summary"] | null): HTMLElement | null {
  if (!summary) return null;
  const card = el("div", "panel card story-now");
  const head = el("div", "head");
  head.append(chip("sparkles"));
  const grow = el("div", "grow");
  grow.append(shellElement("div", "name", "Your world plays with"));
  for (const line of [summary.story, summary.pictures, summary.narration]) grow.append(shellElement("div", "detail", line));
  head.append(grow);
  card.append(head);
  card.style.marginBottom = "1.25rem";
  return card;
}

// Set while the first launch's guided setup runs: who tells the story, then
// voices and music, then the home screen. Story AI opened from the home
// screen or Settings goes straight back home once a choice is saved.
let setupFlow = false;

export function startGuidedSetup(): void {
  setupFlow = true;
  renderLocalAi();
}

// What this computer can run, from the installer's hardware scan, asked
// once per run of the app and said on the local door.
let localFit: Promise<{ hardware: HardwareInfo; tiers: LocalAiTier[] } | null> | null = null;

function hintLocalFit(btn: HTMLButtonElement): void {
  localFit ??= window.odm
    .localAiScan()
    .then((result) => (result.ok ? { hardware: result.hardware, tiers: result.tiers } : null))
    .catch(() => null);
  void localFit.then((fit) => {
    if (!fit || !btn.isConnected) return;
    const desc = btn.querySelector<HTMLElement>(".desc");
    if (desc) localizeShellComputed(desc, () => localAiFit(fit.hardware, fit.tiers, formatShellText).desc);
    const tag = localAiFit(fit.hardware, fit.tiers).tag;
    if (tag) btn.querySelector(".title")?.append(shellElement("span", "tag", tag));
  });
}

export function renderLocalAi(fromHome = false, aiStatus: LocalAiStatus | null = null): void {
  state.screenName = "local-ai";
  if (fromHome) setupFlow = false;
  if (fromHome && !aiStatus) {
    // The entry screen doubles as the status view; fetch once, then re-render
    // with the installed-components card filled in.
    void window.odm.localAiStatus().then((status) => {
      if (state.screenName === "local-ai") renderLocalAi(true, status);
    });
  }
  if (fromHome && !aiStatus) {
    void window.odm
      .localAiSaved()
      .catch(() => null)
      .then((saved) => {
        const summary = saved?.summary ?? null;
        if (summary && JSON.stringify(summary) !== JSON.stringify(currentSummary)) {
          currentSummary = summary;
          if (state.screenName === "local-ai") renderLocalAi(fromHome, aiStatus);
        }
      });
  }
  const choices = el("div", "choices");
  choices.append(
    choice("user", "A person at the table", "No AI. A person runs every table, and the app keeps the sheets, dice and maps.", () =>
      void finishAi({ choice: "human", apiKey: "", model: "", utilityModel: "" }),
    ),
    choice(
      "key",
      "An OpenAI-compatible API key",
      "Pick your provider (OpenAI, OpenRouter, Groq, DeepSeek and more) and paste its key. No GPU needed; each turn is billed to the key.",
      () => renderKeyForm(),
    ),
  );
  // Local models need a desktop GPU, and an agent program runs on a
  // computer; a phone gets the two doors above.
  if (!isAndroid) {
    choices.append(
      choice(
        "wand",
        "An agent you already pay for",
        "Claude Code, Codex, opencode, Grok Build, Pi or the Antigravity CLI tells the story on its own sign-in, with none of its own tools.",
        () => renderHarnessPicker(finishAi, () => renderLocalAi()),
      ),
    );
    const local = choice(
      "cpu",
      "A model on this computer",
      "Free and private: a guided install sized to your hardware. Needs at least {min} GB of graphics memory.",
      () => void startLocalAiFlow(),
    );
    const desc = local.querySelector<HTMLElement>(".desc");
    if (desc) localizeShellComputed(desc, () => formatShellText("Free and private: a guided install sized to your hardware. Needs at least {min} GB of graphics memory.", { min: LOCAL_AI_MINIMUM_GB }));
    hintLocalFit(local);
    choices.append(local);
  }
  show(
    "mid",
    fromHome ? backLink("Home", () => renderHome()) : null,
    intro(
      "Story AI for this device's world",
      "For every campaign in this world. Who runs each table (the AI, you, or a friend) is chosen when that campaign is made.",
    ),
    currentCard(currentSummary),
    localAiStatusCard(aiStatus),
    choices,
    speechCard(),
  );
}

// Speech-to-text for the device world: a human DM speaks summaries and
// notes instead of typing them. The world's server downloads Whisper and
// runs it on this computer (Admin > Speech in the game); this card is the
// same switch where a player looks for AI setup. Desktop only: the phone
// dictates with its own recognizer.
function speechCard(): HTMLElement | null {
  const odm = window.odm;
  if (isAndroid || !odm.localSpeechStatus || !odm.localSpeechInstall) return null;
  const card = el("div", "panel card speech-card");
  const head = el("div", "head");
  head.append(chip("mic"));
  const grow = el("div", "grow");
  const detail = shellElement("div", "detail", "Checking this world's speech-to-text...");
  grow.append(shellElement("div", "name", "Speech to text"), detail);
  head.append(grow);
  const actions = el("div", "actions");
  const bar = el("div", "progress");
  const fill = el("div", "progress-fill");
  bar.append(fill);
  bar.hidden = true;
  card.append(head, bar, actions);
  card.style.marginTop = "1.25rem";

  let timer = 0;
  const paint = (speech: LocalSpeechStatus): void => {
    localizeShellComputed(detail, () => speechSummary(speech, formatShellText));
    const installing = speech.status === "installing";
    bar.hidden = !installing;
    fill.style.width = `${Math.max(3, Math.round(speech.progress * 100))}%`;
    actions.replaceChildren();
    if (!installing && speech.active !== "builtin" && speech.active !== "whisper") {
      actions.append(
        shellButton("secondary", speech.status === "error" ? "Try again" : "Install speech to text", (btn) => {
          btn.disabled = true;
          void odm.localSpeechInstall?.().then(apply);
        }, "download"),
      );
    }
    window.clearTimeout(timer);
    // Poll while the download runs; the card stops once the screen changes.
    if (installing) {
      timer = window.setTimeout(() => {
        if (state.screenName === "local-ai" && card.isConnected) void odm.localSpeechStatus?.().then(apply);
      }, 1000);
    }
  };
  const apply = (result: Awaited<ReturnType<NonNullable<typeof odm.localSpeechStatus>>>): void => {
    if (!card.isConnected && state.screenName !== "local-ai") return;
    if (result.ok) paint(result.speech);
    else localizeShellText(detail, result.error);
  };
  void odm.localSpeechStatus().then(apply);
  return card;
}

// What is installed on this machine right now, with per-component removal.
function localAiStatusCard(status: LocalAiStatus | null): HTMLElement | null {
  if (!status || (!status.installedTierId && !status.comfy.installed)) return null;
  const card = el("div", "panel card");
  const head = el("div", "head");
  head.append(chip("cpu"));
  const grow = el("div", "grow");
  grow.append(el("div", "name", "Installed on this machine"));
  if (status.installedTierId) {
    const utility = status.utilityInstalled ? " + utility model" : "";
    const state = status.busy === "starting"
      ? "starting"
      : !status.running
        ? "stopped"
        : status.external
          ? "running (a server started outside the app answers on its port)"
          : "running";
    grow.append(el("div", "detail", `${status.installedLabel || "Story model"}${utility}: ${state}.`));
    // Which build and which card, so "it runs on my integrated graphics"
    // can be seen here rather than guessed from the speed.
    if (status.engine) grow.append(el("div", "detail", `Engine: ${status.engine}.`));
    // What stopped it, in the manager's words: a missing engine, a crash
    // with its exit code, a server that keeps dying. Without this line a
    // stopped AI only ever surfaced as a failed turn in the campaign.
    if (status.error) grow.append(el("p", "error", status.error));
  }
  if (status.comfy.installed) {
    grow.append(
      el("div", "detail", `Image generation (ComfyUI): ${status.comfy.running ? "running" : "stopped"}.`),
    );
    if (status.comfy.error) grow.append(el("p", "error", status.comfy.error));
  }
  head.append(grow);
  card.append(head);
  const actions = el("div", "actions");
  if (status.comfy.installed && status.comfy.error) {
    const log = comfyLogButton();
    if (log) actions.append(log);
  }
  if (status.installedTierId && !status.running && !status.busy) {
    actions.append(
      button("secondary", "Start the story AI", (btn) => {
        btn.disabled = true;
        btn.textContent = "Starting...";
        void window.odm.localAiStart().then((result) => {
          if (result.ok) renderLocalAi(true, result.status);
          else renderError(result.error);
        });
      }, "play"),
    );
  }
  const uninstall = (label: string, component: "text" | "images", prompt: string): void => {
    actions.append(
      button("quiet danger", label, (btn) => {
        if (!confirm(prompt)) return;
        btn.disabled = true;
        void window.odm.localAiUninstall(component).then((result) => {
          if (!result.ok) renderError(result.error);
          else if (result.warning) renderWarning(result.warning);
          else renderLocalAi(true, result.status);
        });
      }),
    );
  };
  if (status.installedTierId) {
    uninstall(
      "Uninstall story AI",
      "text",
      "Delete the local story model and AI engine? Your campaigns stay; the AI stops until you set one up again.",
    );
  }
  if (status.comfy.installed) {
    uninstall(
      "Uninstall image AI",
      "images",
      "Delete ComfyUI and the image model? Existing campaign art stays.",
    );
  }
  card.append(actions);
  card.style.marginBottom = "1.25rem";
  return card;
}

// ---------- local AI installer ----------

async function startLocalAiFlow(): Promise<void> {
  state.screenName = "local-ai-scan";
  show("narrow", loadingScreen("Checking this machine", "Measuring memory and graphics hardware..."));
  const result = await window.odm.localAiScan();
  if (!result.ok) {
    renderError(result.error);
    return;
  }
  renderLocalAiTiers(result.hardware, result.tiers);
}

function renderLocalAiTiers(hardware: HardwareInfo, tiers: LocalAiTier[]): void {
  state.screenName = "local-ai-tiers";
  const gpu = hardware.gpuName || "This machine";
  const memory = hardware.unifiedMemory
    ? `${hardware.ramGb} GB unified memory`
    : `${hardware.vramGb} GB graphics memory, ${hardware.ramGb} GB RAM`;
  const choices = el("div", "choices");
  for (const tier of tiers) {
    const tag = tier.installed ? "installed" : tier.recommended ? "recommended" : "";
    // A tier that fits only with part of it in system memory says what that
    // costs, so nobody picks the slow one thinking it is the better one.
    const desc = `${tier.detail} ${tier.sizeGb} GB download${
      !tier.fits && !tier.installed
        ? `; needs about ${tier.needsGb} GB of memory`
        : tier.systemMemory
          ? `. Too big for this card: part of it runs from system memory, so every turn is slower`
          : ""
    }.`;
    const btn = choice(
      "sparkles",
      tier.label,
      desc,
      tier.fits ? () => renderLocalAiInstall(tier) : undefined,
      tag,
    );
    btn.disabled = !tier.fits;
    choices.append(btn);
  }
  // An anchor, as on the help screen: both hosts hand an off-origin link to
  // the system browser.
  const needs = el("a", "btn secondary", "");
  needs.href = REQUIREMENTS_URL;
  needs.target = "_blank";
  needs.rel = "noopener noreferrer";
  needs.append(icon("book"), document.createTextNode("What each storyteller needs"));
  const needsLine = el("div", "actions");
  needsLine.style.marginTop = "1rem";
  needsLine.append(needs);
  show(
    "mid",
    backLink("Story AI", () => renderLocalAi()),
    intro(
      "Pick your storyteller",
      tiers.some((tier) => tier.fits)
        ? `${gpu}: ${memory}. Greyed-out choices need more memory.`
        : `${gpu}: ${memory}. A local storyteller needs at least ${LOCAL_AI_MINIMUM_GB} GB of graphics memory (24 GB of memory on a Mac), so this machine is below it. An API key, an agent you already pay for or a person at the table tells the story here instead.`,
    ),
    gpuPicker(hardware),
    choices,
    needsLine,
  );
}

// More than one graphics adapter (an integrated GPU beside a card, two
// cards): the player says which one runs the storyteller. The scan's pick
// (the discrete card with the most memory) comes preselected; a change
// re-sizes the choices below and is kept for the install and every start.
function gpuPicker(hardware: HardwareInfo): HTMLElement | null {
  const gpus = hardware.gpus ?? [];
  if (gpus.length < 2) return null;
  const wrap = el("label", "", "Graphics card for the storyteller");
  const select = el("select");
  for (const gpu of gpus) {
    const memory = gpu.integrated ? "integrated, shares system memory" : `${gpu.vramGb} GB`;
    const option = el("option", "", `${gpu.name} (${memory})`);
    option.value = gpu.id;
    select.append(option);
  }
  select.value = hardware.gpuId ?? "";
  select.addEventListener("change", () => {
    const gpuId = select.value;
    localFit = null;
    show("narrow", loadingScreen("Checking this machine", "Sizing the storytellers for that graphics card..."));
    void window.odm.localAiScan(gpuId).then((result) => {
      if (!result.ok) {
        renderError(result.error);
        return;
      }
      renderLocalAiTiers(result.hardware, result.tiers);
    });
  });
  wrap.append(select);
  const card = formCard(wrap);
  card.style.marginBottom = "1rem";
  return card;
}

function progressCard(label: HTMLElement): { card: HTMLElement; fill: HTMLElement } {
  const card = el("div", "glass grain form-card");
  const bar = el("div", "progress");
  const fill = el("div", "progress-fill");
  bar.append(fill);
  card.append(bar, label);
  return { card, fill };
}

function renderLocalAiInstall(tier: LocalAiTier): void {
  state.screenName = "local-ai-install";
  const label = el("p", "hint", "Starting...");
  const { card, fill } = progressCard(label);
  aiProgress.current = { fill, label };
  show(
    "narrow",
    intro(
      `Setting up ${tier.label.toLowerCase()}`,
      "Keep the app open. Large downloads resume where they left off if interrupted.",
    ),
    card,
  );
  void window.odm.localAiInstall(tier.id).then((result) => {
    aiProgress.current = null;
    if (!result.ok) {
      show(
        "narrow",
        backLink("Story AI", () => void startLocalAiFlow()),
        intro(`Setting up ${tier.label.toLowerCase()}`, ""),
        formCard(el("p", "error", result.error)),
      );
      return;
    }
    // Next stop: images, unless ComfyUI is already there. A wiring warning
    // rides along so it is seen before the world swallows the screen.
    if (result.status.comfy.installed) {
      if (result.warning) renderWarning(result.warning);
      else void enterLocalWorld();
    } else {
      renderComfyOffer(result.warning);
    }
  });
}

// Every Story AI path ends here: the guided setup goes on to voices and
// music, anything else back to the home screen (the world's home is the
// app's, src/renderer/game-screen.ts).
async function enterLocalWorld(): Promise<void> {
  if (setupFlow) {
    setupFlow = false;
    renderMediaSetup(() => void playLocal(null).then(() => (state.joinIntent = null)));
    return;
  }
  await playLocal(null);
  state.joinIntent = null;
}

// Success with a caveat: something installed fine but its settings PATCH
// failed. One screen, one Continue, no pretending it fully worked.
function renderWarning(warning: string, title = "Installed, with one loose end", tone: "error" | "hint" = "error"): void {
  state.screenName = "local-ai-warning";
  const card = formCard(el("p", tone, warning));
  const cont = button("primary", "Continue", () => void enterLocalWorld(), "play");
  cont.classList.add("block");
  card.append(cont);
  show("narrow", intro(title, ""), card);
}

// Opens the folder with comfy.log selected, which every image install and
// start error names: without it the file sat several folders deep in the
// app's data, and a player could not find it to report the failure.
function comfyLogButton(): HTMLElement | null {
  const reveal = window.odm.showComfyLog;
  return reveal ? button("secondary", "Show comfy.log", () => void reveal(), "scroll") : null;
}

// Asks first whether a ComfyUI the player runs themselves answers: then the
// world paints with theirs, and the app's 15 GB install, which would only be
// shadowed by it (and failed on their Python for one player), is not offered.
function renderComfyOffer(warning: string): void {
  const from = state.screenName;
  const probe = window.odm.localAiOutsideComfy?.().catch(() => ({ origin: null })) ?? Promise.resolve({ origin: null });
  void probe.then(({ origin }) => {
    if (state.screenName !== from) return;
    if (origin) renderOutsideComfyOffer(origin, warning);
    else renderComfyInstallOffer(warning);
  });
}

function renderOutsideComfyOffer(origin: string, warning: string): void {
  state.screenName = "local-ai-comfy";
  const choices = el("div", "choices");
  const use = choice(
    "image",
    "Use the ComfyUI already running here",
    `Nothing to download. The world paints with yours at ${origin}, using the models you already have.`,
    () => void useOutsideComfy(),
  );
  use.querySelector(".title")?.append(el("span", "tag", "suggested"));
  choices.append(
    use,
    choice("play", "Skip for now", "Play with the story model only. You can add images later.", () =>
      void enterLocalWorld(),
    ),
  );
  show(
    "mid",
    intro(
      "Paint with your ComfyUI?",
      "A ComfyUI is already running on this computer. The world can paint scene art with it, free and private. You pick which of its models paints in the game's admin settings, under Images.",
    ),
    warning ? el("p", "error", warning) : null,
    choices,
  );
}

async function useOutsideComfy(): Promise<void> {
  const use = window.odm.localAiUseOutsideComfy;
  if (!use) return;
  const result = await use();
  if (!result.ok) renderComfyOffer(result.error);
  else if (result.warning) renderWarning(result.warning, "Pictures come from your ComfyUI");
  else if (result.note) renderWarning(result.note, "Pictures come from your ComfyUI", "hint");
  else void enterLocalWorld();
}

function renderComfyInstallOffer(warning: string): void {
  state.screenName = "local-ai-comfy";
  const choices = el("div", "choices");
  choices.append(
    choice(
      "image",
      "Install image generation (ComfyUI)",
      "One big download now; scene images in your campaigns from then on.",
      () => renderComfyInstall(),
    ),
    choice("play", "Skip for now", "Play with the story model only. You can add images later.", () =>
      void enterLocalWorld(),
    ),
  );
  // This screen follows the storyteller's install, so the pictures would
  // run on the card it was just sized to fill: said before the download,
  // from a scan of the card the player picked for it.
  const shared = el("p", "hint");
  shared.setAttribute("role", "note");
  // Room before the two choices, which a hint above a form does not need.
  shared.style.marginBottom = "0.75rem";
  shared.hidden = true;
  void window.odm
    .localAiScan()
    .then((result) => {
      if (!result.ok || !shared.isConnected || !sharedCardNote(result.hardware)) return;
      localizeShellComputed(shared, () => sharedCardNote(result.hardware, formatShellText));
      shared.hidden = false;
    })
    .catch(() => {});
  show(
    "mid",
    intro(
      "Add local image generation?",
      "ComfyUI with the Stable Diffusion XL model paints scene art on your GPU, free and private. About 15 GB all told (Python packages included); needs Python 3.10 to 3.14 and Git installed. You can remove it later from the Story AI screen.",
    ),
    warning ? el("p", "error", warning) : null,
    shared,
    choices,
  );
}

function renderComfyInstall(): void {
  state.screenName = "local-ai-comfy-install";
  const label = el("p", "hint", "Starting...");
  const { card, fill } = progressCard(label);
  aiProgress.current = { fill, label };
  show(
    "narrow",
    intro(
      "Setting up image generation",
      "Keep the app open. The big downloads resume where they left off if interrupted.",
    ),
    card,
  );
  void window.odm.localAiInstallComfy().then((result) => {
    aiProgress.current = null;
    if (!result.ok) {
      show(
        "narrow",
        backLink("Back", () => renderComfyOffer("")),
        intro("Setting up image generation", ""),
        formCard(el("p", "error", result.error), comfyLogButton()),
      );
      return;
    }
    if (result.warning) renderWarning(result.warning);
    else void enterLocalWorld();
  });
}

// Set once the player types in the key form, so a late answer about the
// saved key never redraws the form out from under them.
let keyFormTouched = false;

// A model picked from what the key lists, with the catalog's pick marked, so
// nobody has to know a model's name. Until the key is checked the picker
// waits; a key whose list cannot be read gets a name field instead, since it
// may still serve a model by name. `blank` names the empty choice where one
// is allowed (the utility model follows the Game Master's).
function modelPicker(labelText: string, initial: string, blank = "") {
  const label = shellElement("label", "", labelText);
  const select = el("select");
  const typed = el("input");
  typed.type = "text";
  typed.autocomplete = "off";
  typed.spellcheck = false;
  localizeShellPlaceholder(typed, "The model's name, as your provider gives it");
  label.append(select, typed);
  // The pick to keep across a re-list: the saved model, then the player's.
  let current = initial;
  const option = (value: string, text: string) => {
    const entry = el("option", "", text);
    entry.value = value;
    return entry;
  };
  const waiting = () => {
    select.hidden = false;
    typed.hidden = true;
    select.disabled = true;
    select.replaceChildren(option("", shellText("Enter the key first")));
  };
  const byName = () => {
    select.hidden = true;
    typed.hidden = false;
    typed.value = current;
  };
  select.addEventListener("change", () => {
    current = select.value;
  });
  typed.addEventListener("input", () => {
    current = typed.value.trim();
  });
  waiting();
  return {
    label,
    waiting,
    reset: () => {
      current = "";
      waiting();
    },
    fill: (models: ReadonlyArray<{ id: string; label: string }>, recommended: string) => {
      if (!models.length) {
        byName();
        return;
      }
      select.hidden = false;
      typed.hidden = true;
      select.disabled = false;
      const entries = models.map((model) =>
        option(model.id, model.id === recommended ? `${model.label}${shellText(" (recommended)")}` : model.label),
      );
      // A saved model the list no longer names stays pickable.
      if (current && !models.some((model) => model.id === current)) entries.push(option(current, current));
      select.replaceChildren(...(blank ? [option("", shellText(blank))] : []), ...entries);
      if (!blank && !current) current = recommended || models[0]?.id || "";
      select.value = current;
    },
    typed: byName,
    value: () => (typed.hidden ? select.value : typed.value.trim()),
    onChange: (handler: () => void) => {
      select.addEventListener("change", handler);
      typed.addEventListener("input", handler);
    },
    focus: () => (typed.hidden ? select.focus() : typed.focus()),
  };
}

// The API key door: the provider first (OpenAI and the other providers that
// speak its API, or an address typed for Another provider), then its key and
// the models that key lists. Pictures, voices and the Fast tier are offered
// only on OpenAI, the one key that runs them.
function renderKeyForm(saved: SavedAi | null = null): void {
  state.screenName = "local-ai-key";
  keyFormTouched = false;
  if (!saved) {
    // Asked once per visit: a device that already holds a key shows it as
    // saved, at its own provider, and keeps its models, so changing one never
    // means pasting the key again. The form is usable at once; the answer only
    // fills it in.
    void window.odm
      .localAiSaved()
      .catch(() => null)
      .then((answer) => {
        if (answer?.keySaved && state.screenName === "local-ai-key" && !keyFormTouched) {
          renderKeyForm(answer);
        }
      });
  }
  const savedProvider: KeyProviderId = saved?.keySaved ? providerForUrl(saved.baseUrl) : "openai";
  const form = el("form");

  const providerLabel = shellElement("label", "", "Provider");
  const providerField = el("select");
  for (const entry of KEY_PROVIDERS) {
    const option = entry.id === "other" ? shellElement("option", "", "Another provider") : el("option", "", entry.label);
    option.value = entry.id;
    providerField.append(option);
  }
  providerField.value = savedProvider;
  providerLabel.append(providerField);
  const [addressLabel, addressField] = shellInput("Provider address", "url", savedProvider === "other" ? saved?.baseUrl ?? "" : "");
  addressField.placeholder = "https://api.example.com/v1";
  addressField.autocomplete = "off";
  addressField.spellcheck = false;
  const addressHint = shellElement("p", "hint", "Where the provider's OpenAI-compatible API answers, as its documentation gives it.");
  const getKey = el("a", "key-link");
  getKey.target = "_blank";
  getKey.rel = "noopener noreferrer";

  const [keyLabel, keyField] = shellInput("API key", "password");
  // No model is named by the app: both fields offer what the key lists, the
  // storyteller's filled with the catalog's pick once the list arrives.
  const model = modelPicker("Game Master model", saved?.model || "");
  const utility = modelPicker("Utility model (cheaper, for summaries)", saved?.utilityModel || "", "Same as the Game Master model");
  const listing = el("p", "hint");
  // Fast for each role on its own: OpenAI's API is asked for it for any
  // named model, at the premium price, so a choice for the storyteller does
  // not spend it on every summary too.
  const speed = speedChoice(saved?.fast === true, { label: "Fast processing for the Game Master (premium price)" });
  const utilitySpeed = speedChoice(saved?.utilityFast === true, {
    label: "Fast processing for the utility model (premium price)",
    note: false,
  });
  // Reading the story aloud on the same key: suggested, since the key is
  // already here, and billed per passage, so the player ticks it.
  const narrateRow = el("label", "check-row");
  const narrateBox = el("input");
  narrateBox.type = "checkbox";
  narrateBox.checked = saved?.summary ? /OpenAI's voices/.test(saved.summary.narration) : false;
  narrateRow.append(narrateBox, shellElement("span", "", "Read the story aloud with OpenAI's voices too (suggested; billed per passage)"));
  // The cheaper helper model and the paid speed tiers are tuning: closed
  // until wanted, and the defaults work without them.
  const tuning = el("details", "tuning");
  const tuningSummary = el("summary");
  tuning.append(tuningSummary, utility.label, utilitySpeed.row, speed.row);
  const scope = el("p", "hint");

  const chosen = () => keyProvider(providerField.value);
  const address = () => keyBaseUrl({ provider: providerField.value, baseUrl: addressField.value });
  // The saved key stands only at the address it was saved for: another
  // provider's form asks for its own key.
  const keptHere = () => saved?.keySaved === true && sameKeyHost(saved.baseUrl, address());
  const isOpenAiPick = () => chosen().id === "openai";
  const offerFast = () => {
    speed.offer(isOpenAiPick() && openAiFastModel(model.value()));
    utilitySpeed.offer(isOpenAiPick() && openAiFastModel(utility.value() || model.value()));
  };

  // The key's models, as the device's server lists them; a later answer
  // replaces an earlier one, and a stale one is dropped.
  let ticket = 0;
  const listModels = (apiKey: string) => {
    const mine = (ticket += 1);
    const baseUrl = address();
    if (!baseUrl) {
      localizeShellText(listing, "Enter the provider's address to see the models its key can use.");
      return;
    }
    localizeShellText(listing, "Listing the models your key can use…");
    void window.odm
      .localAiModels(apiKey, baseUrl)
      .catch(() => ({ ok: false as const, error: "Your key's models could not be listed." }))
      .then((result) => {
        if (mine !== ticket || state.screenName !== "local-ai-key") return;
        if (!result.ok) {
          // A key that cannot be listed may still serve a model by name.
          model.typed();
          utility.typed();
          localizeShellText(listing, result.error);
          offerFast();
          return;
        }
        model.fill(result.models, result.recommended);
        utility.fill(result.models, result.recommended);
        offerFast();
        localizeShellComputed(listing, () => result.models.length
          ? formatShellText("Your key lists {count} models that can tell the story.", { count: result.models.length })
          : shellText("Your key lists no models that can tell the story."));
      });
  };

  // Everything that follows the provider: its address field, its key link
  // and placeholder, and what only OpenAI's key can do.
  const showProvider = () => {
    const provider = chosen();
    const other = provider.id === "other";
    addressLabel.hidden = !other;
    addressHint.hidden = !other;
    getKey.hidden = !provider.keyUrl;
    if (provider.keyUrl) {
      getKey.href = provider.keyUrl;
      localizeShellComputed(getKey, () => formatShellText("Get a key from {provider}", { provider: provider.label }));
    }
    localizeShellPlaceholder(keyField, keptHere() ? "Saved on this device. Blank keeps it." : provider.keyPlaceholder || "Your provider's API key");
    const openAi = isOpenAiPick();
    narrateRow.hidden = !openAi;
    localizeShellText(tuningSummary, openAi ? "Optional tuning: helper model and speed" : "Optional tuning: helper model");
    localizeShellText(
      scope,
      openAi
        ? "One key for this whole device: every campaign here uses it, new or old, for the story and for pictures."
        : "One key for this whole device: every campaign here uses it, new or old, for the story. Pictures stay as they are.",
    );
    offerFast();
  };

  const freshList = () => {
    ticket += 1;
    model.waiting();
    utility.waiting();
    const typed = keyField.value.trim();
    if (typed) listModels(typed);
    else if (keptHere()) listModels("");
    else localizeShellText(listing, "Enter the key to see the models it can use.");
  };
  providerField.addEventListener("change", () => {
    // Another provider's models are not this one's.
    if (!keptHere()) {
      model.reset();
      utility.reset();
    }
    showProvider();
    freshList();
  });
  addressField.addEventListener("change", freshList);
  model.onChange(offerFast);
  utility.onChange(offerFast);
  keyField.addEventListener("change", () => {
    const typed = keyField.value.trim();
    // A pasted key often says whose it is: under the wrong provider it moves
    // the pick, and says so.
    const moved = keySwitch(chosen().id, typed);
    if (moved) {
      providerField.value = moved;
      model.reset();
      utility.reset();
      showProvider();
      localizeShellComputed(listing, () => formatShellText("That looks like a {provider} key, so {provider} is chosen.", { provider: keyProvider(moved).label }));
    }
    if (typed) listModels(typed);
  });
  showProvider();
  if (keptHere()) listModels("");
  else localizeShellText(listing, "Enter the key to see the models it can use.");

  const error = el("p", "error");
  const submit = shellButton("primary", "Save and play");
  submit.type = "submit";
  submit.classList.add("block");
  form.append(providerLabel, addressLabel, addressHint, keyLabel, getKey, model.label, listing, narrateRow, tuning, scope, error, submit);
  form.addEventListener("input", () => {
    keyFormTouched = true;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (chosen().id === "other" && !addressField.value.trim()) {
      localizeShellText(error, "Enter your provider's address, as its documentation gives it.");
      addressField.focus();
      return;
    }
    if (!model.value()) {
      localizeShellText(error, "Choose the Game Master model from the ones your key lists.");
      model.focus();
      return;
    }
    submit.disabled = true;
    localizeShellText(error, "");
    const openAi = isOpenAiPick();
    const setup: AiSetup = {
      choice: "key",
      provider: chosen().id,
      baseUrl: chosen().id === "other" ? addressField.value.trim() : "",
      apiKey: keyField.value.trim(),
      model: model.value(),
      utilityModel: utility.value(),
      fast: openAi && speed.fast(),
      utilityFast: openAi && utilitySpeed.fast(),
      narrate: openAi && narrateBox.checked,
    };
    void finishAi(setup).catch(() => undefined).then(() => {
      submit.disabled = false;
    });
  });
  show(
    "narrow",
    backLink("Story AI", () => renderLocalAi()),
    intro(
      "Connect an OpenAI-compatible API key",
      "The key is stored by your local server and never shared with players.",
    ),
    formCard(form),
  );
  providerField.focus();
}

// Saves the choice, then opens the world, or goes on to `next` (the agent
// door's offer to paint too) when there is one.
async function finishAi(setup: AiSetup, next?: () => void): Promise<void> {
  const result = await window.odm.localConfigureAi(setup);
  if (!result.ok) {
    renderError(result.error);
    return;
  }
  currentSummary = null;
  // Saved, with a model the key's list did not settle: said once, with
  // where to pick it, before the world opens.
  if (result.notice) {
    renderAiNotice(result.notice);
    return;
  }
  if (next) {
    next();
    return;
  }
  await enterLocalWorld();
}

// After an agent that can paint is chosen: the same sign-in can paint the
// portraits, scenes and maps too. One test map first, painted the way a
// table asks for one; only a picture that comes back switches it on. A
// ComfyUI already installed here keeps painting, free, so the offer is not
// made.
export function renderAgentPictures(agent: string): void {
  state.screenName = "local-ai-agent-pictures";
  const odm = window.odm;
  if (!odm.localHarnessPictures) {
    void enterLocalWorld();
    return;
  }
  void odm.localAiStatus().then((status) => {
    if (status.comfy.installed) {
      void enterLocalWorld();
      return;
    }
    const choices = el("div", "choices");
    const paint = choice("image", `Let ${agent} paint`, "One test map now, the way a table asks for one. Pictures then come from the same sign-in and plan it tells the story on.", () =>
      void paintTest(),
    );
    paint.querySelector(".title")?.append(el("span", "tag", "suggested"));
    choices.append(
      paint,
      choice("play", "Not now", "Tables use painted placeholders. You can switch this on later in Admin > Image generation.", () => void enterLocalWorld()),
    );
    show(
      "mid",
      intro(`${agent} can paint too`, `${agent} tells your world's story now. It has an image tool of its own, so the same sign-in can paint character portraits, scenes and battle maps.`),
      choices,
    );
  });
  async function paintTest(): Promise<void> {
    const label = el("p", "hint", `Asking ${agent} for a test map. This can take a minute or two.`);
    const { card } = progressCard(label);
    card.querySelector(".progress")?.classList.add("indeterminate");
    show("narrow", intro(`${agent} is painting`, "Keep the app open."), card);
    const result = await odm.localHarnessPictures!().catch((err: unknown) => ({ ok: false as const, error: String(err) }));
    if (!result.ok) {
      const retry = formCard(
        el("p", "error", result.error),
        button("primary", "Try again", () => void paintTest(), "refresh"),
        button("quiet", "Not now", () => void enterLocalWorld()),
      );
      show("narrow", intro("The test map did not come back", "Nothing was switched on. Tables keep their placeholders."), retry);
      return;
    }
    const cont = button("primary", "Continue", () => void enterLocalWorld(), "play");
    cont.classList.add("block");
    // A map that painted but could not be fetched to show still counts:
    // the world paints with the agent already, so only the words change.
    const painted = result.image ? "It painted this" : "It painted a test map";
    let img: HTMLImageElement | null = null;
    if (result.image) {
      img = el("img", "agent-test-picture");
      img.src = result.image;
      img.alt = "The test map";
    }
    show(
      "narrow",
      intro(`${agent} paints your tables`, result.moved ? `${painted}, and ${result.moved} campaign${result.moved === 1 ? "" : "s"} that could not paint now use it too.` : `${painted}. New campaigns paint with it from now on.`),
      formCard(img, cont),
    );
  }
}

function renderAiNotice(notice: string): void {
  state.screenName = "local-ai-notice";
  const card = formCard(el("p", "sub", notice));
  const cont = button("primary", "Continue", () => void enterLocalWorld(), "play");
  cont.classList.add("block");
  card.append(cont);
  show("narrow", intro("Your key is saved", ""), card);
}
