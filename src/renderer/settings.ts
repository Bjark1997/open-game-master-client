// App settings, reachable from every screen: updates, the device world's
// switches (Story AI, its account page, sharing online with copy, share
// and QR), the home screen's hide-offline toggle, help and the tour, and
// the legal links. Servers keep their own account settings; this screen
// says so and points there.
import {
  applyDeckLayout,
  backLink,
  closeOverlay,
  intro,
  onLeaveScreen,
  show,
  showOverlay,
  updateControls,
} from "./chrome.js";
import { HostClient } from "./api/host.js";
import { shellButton as button, chip, copyText, el, icon, input, shellElement, spinner } from "./dom.js";
import type { IconName } from "./dom.js";
import { forgetSavedPictures } from "./game/object-urls.js";
import { isGameShowing, mountAppearance, mountDeviceSettings } from "./game-screen.js";
import { offlineToggle, openOnPrimaryHost, renderHome } from "./home.js";
import { GUIDE_URL, renderHelp } from "./help.js";
import { openLocal, shareRow } from "./local.js";
import { renderLocalAi } from "./local-ai.js";
import { formatShellText, localizeShellComputed, localizeShellLabel, localizeShellText, shellText } from "./shell-language.js";
import { DEVICE, isAndroid, refresh, refreshFeed, state } from "./state.js";
import { PAD_LEGEND, deckStatusLine, type DeckChoice } from "../shared/deck.js";
import { describePreview, formatBytes, type WorldPreview } from "../shared/world-transfer.js";
import { RESET_PHRASE, describeVerify } from "../shared/diagnostics.js";
import { asksLocalAdmin, saysLocalAdmin } from "../shared/home-view-logic.js";
import { forgetSteamNote, steamRows } from "./steam.js";
import { startAppTour } from "./tour.js";
import { forgetWorldMedia, worldMediaSection } from "./world-media.js";

export function section(iconName: IconName, title: string, detail: string): {
  card: HTMLElement;
  body: HTMLElement;
} {
  const card = el("section", "panel ornate grain settings-section");
  const head = el("div", "settings-head");
  head.append(chip(iconName));
  const text = el("div", "grow");
  text.append(shellElement("h3", "", title));
  if (detail) text.append(shellElement("p", "detail", detail));
  head.append(text);
  const body = el("div", "settings-body");
  card.append(head, body);
  return { card, body };
}

export function row(label: string, control: HTMLElement): HTMLElement {
  const line = el("div", "settings-row");
  line.append(shellElement("span", "grow", label), control);
  return line;
}

// The visual theme and day or night: the server's AppearancePicker, drawn by
// the game bundle into this card. The title screen, the drawer, these
// screens and every table follow the choice; Follow campaign keeps Arcane
// here and takes each campaign's own theme at its table.
function appearanceSection(): HTMLElement {
  const { card, body } = section("sparkles", "Appearance", "");
  const host = el("div", "game-root device-settings");
  host.append(spinner());
  body.append(host);
  // The picker links to a page of the host's (the workshops, where a theme
  // of your own is made). Over a world the world goes there itself, and
  // Settings steps aside; with none open the shell opens the page.
  host.addEventListener("click", (event) => {
    const href = (event.target as Element | null)?.closest("a[href]")?.getAttribute("href") ?? "";
    if (!href.startsWith("/") || href.startsWith("//")) return;
    if (isGameShowing()) closeOverlay();
    else openOnPrimaryHost(href);
  });
  let gone = false;
  let unmount: (() => void) | null = null;
  onLeaveScreen(() => {
    gone = true;
    unmount?.();
  });
  void mountAppearance(host)
    .then((release) => {
      if (gone) release();
      else unmount = release;
    })
    .catch(() => {
      host.replaceChildren(shellElement("p", "hint", "The theme choices did not load."));
    });
  return card;
}

// Microphone, playback, levels and dice: the server's own DeviceSettings
// panel, drawn by the game bundle into this card. Its controls write the
// stores the table reads, so a call or table in progress follows along.
function audioSection(): HTMLElement {
  const { card, body } = section("sliders", "Audio and dice", "");
  const host = el("div", "game-root device-settings");
  host.append(spinner());
  body.append(host);
  // The panel arrives after the screen is shown; whichever comes first,
  // leaving the screen takes the panel (and any microphone test) down.
  let gone = false;
  let unmount: (() => void) | null = null;
  onLeaveScreen(() => {
    gone = true;
    unmount?.();
  });
  void mountDeviceSettings(host)
    .then((release) => {
      if (gone) release();
      else unmount = release;
    })
    .catch(() => {
      host.replaceChildren(shellElement("p", "hint", "The audio and dice controls did not load."));
    });
  return card;
}

// The Steam Deck layout and the controller (src/shared/deck.ts): Auto, On
// or Off, what the app found about this machine, and what every control
// does. Desktop only; the window itself follows the choice next start.
function deckSection(): HTMLElement | null {
  const deck = state.appInfo?.deck;
  const setChoice = window.odm.setDeckChoice;
  if (isAndroid || !deck || !setChoice) return null;
  const { card, body } = section("gamepad", "Steam Deck and controllers", deckStatusLine(deck, (key, vars = {}) => formatShellText(key, vars)));
  const choices = el("div", "deck-choice");
  choices.setAttribute("role", "radiogroup");
  localizeShellLabel(choices, "Steam Deck layout", false);
  const options: readonly [DeckChoice, string][] = [
    ["auto", "Auto"],
    ["on", "On"],
    ["off", "Off"],
  ];
  for (const [choice, label] of options) {
    const btn = button("secondary", label, () => {
      void setChoice(choice).then((next) => {
        if (next && state.appInfo) state.appInfo.deck = next;
        applyDeckLayout();
        renderSettings();
      });
    });
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(deck.choice === choice));
    choices.append(btn);
  }
  body.append(row("Deck layout. Auto turns it on on a Steam Deck and in Steam's Game Mode", choices), ...steamRows());
  const legend = el("dl", "pad-legend");
  for (const entry of PAD_LEGEND) legend.append(el("dt", "", entry.control), shellElement("dd", "", entry.does));
  body.append(shellElement("span", "settings-label", "Controller buttons"), legend);
  return card;
}

// Stable or beta updates (src/main/updater.ts). Asked for on each paint, like
// portal mode; until the answer lands the switch shows stable.
let betaUpdates: boolean | null = null;
// Discord's Rich Presence (src/main/discord-presence.ts); on until the
// answer lands, as it is by default.
let discordPresence: boolean | null = null;

function appSection(): HTMLElement {
  const version = state.appInfo?.version ? `Version ${state.appInfo.version}` : "";
  // A store install has no update controls and no beta channel: the store
  // brings every update (src/main/updater.ts).
  const kind = state.appInfo?.installKind;
  const store = isAndroid ? "Google Play" : kind === "store" ? "the Microsoft Store" : kind === "snap" ? "the Snap Store" : "";
  const { card, body } = section(
    "cpu",
    "This app",
    store ? `${version}${version ? ". " : ""}Updates arrive through ${store}.` : version,
  );
  if (!store) {
    const note = el("p", "settings-note", state.updateNote);
    body.append(note, updateControls(() => renderSettings()));
    const askChannel = window.odm.updateChannel;
    const setChannel = window.odm.setUpdateChannel;
    if (askChannel && setChannel) {
      if (betaUpdates === null) {
        void askChannel().then((channel) => {
          betaUpdates = channel === "beta";
          if (state.screenName === "settings") renderSettings();
        });
      }
      body.append(
        row(
          "Beta updates: each night's build, before it reaches stable",
          switchButton(betaUpdates ?? false, (next) => {
            betaUpdates = next;
            void setChannel(next ? "beta" : "stable").then(() => {
              state.updateStatus = null;
              state.updateNote = next ? "Beta updates are on." : "Back on stable releases. This build stays until a stable one passes it.";
              if (state.screenName === "settings") renderSettings();
            });
          }),
        ),
      );
    }
  }
  const askPresence = window.odm.discordPresence;
  const setPresence = window.odm.setDiscordPresence;
  if (askPresence && setPresence) {
    if (discordPresence === null) {
      void askPresence().then((on) => {
        discordPresence = on;
        if (state.screenName === "settings") renderSettings();
      });
    }
    body.append(
      row(
        "Show what you're playing in Discord",
        switchButton(discordPresence ?? true, (next) => {
          discordPresence = next;
          void setPresence(next);
        }),
      ),
    );
  }
  return card;
}

// The account this computer's running world last confirmed as an admin, kept
// only so a redraw shows the Admin panel button at once. The world is asked
// again on every draw and its answer stands.
let confirmedAdmin = "";

function deviceSection(): HTMLElement | null {
  const local = state.local;
  if (local.state === "unavailable") return null;
  const { card, body } = section(
    isAndroid ? "globe" : "monitor",
    DEVICE,
    local.firstRun
      ? "Not started yet. Start it from the home screen."
      : local.username
        ? `Playing as ${local.username}.${local.lanOrigin ? ` On your Wi-Fi at ${local.lanOrigin}.` : ""}`
        : "",
  );
  if (local.firstRun) return card;
  body.append(
    row(
      "Who tells the story",
      button("secondary", "Story AI", () => renderLocalAi(true), "sparkles"),
    ),
  );
  // Opening the page wakes the world when it sleeps.
  const account = button("secondary", "Open", () => void openLocal("/settings"), "user");
  const profile = row("Your name and avatar in this world", account);
  body.append(profile);
  if (asksLocalAdmin(local, isAndroid)) {
    // Ask the running world who is signed in, without waking it just to
    // show Settings. The Admin page also checks the session on entry.
    const admin = button("secondary", "", () => void openLocal("/admin"), "gear");
    admin.append(localizeShellText(el("span"), "Admin panel"));
    const offer = (on: boolean): void => {
      if (on) profile.append(admin);
      else admin.remove();
    };
    // Every status event redraws this screen: without the last answer the
    // button dropped out and came back each time the world was asked again.
    offer(confirmedAdmin !== "" && confirmedAdmin === local.username);
    const asked = local.username;
    void window.odm
      .hostSession("local")
      .then(async (session) => (session ? saysLocalAdmin(await new HostClient(session).json<unknown>("/api/auth/me")) : false))
      .catch(() => false)
      .then((isAdmin) => {
        confirmedAdmin = isAdmin ? asked : "";
        offer(isAdmin);
      });
  }
  const share = el("div", "settings-share");
  share.append(el("span", "settings-label", isAndroid ? "Share online" : "Sharing"));
  share.append(
    local.state === "running"
      ? shareRow()
      : shellElement("p", "hint", "Your world is asleep. Open one of its tables to share it."),
  );
  body.append(share);
  return card;
}

// Moving the device world to another device (src/shared/world-transfer.ts):
// export packs it into one file the person saves, import checks a file they
// pick, says what is in it, and only then replaces the world. The note is
// kept outside the card: the screen repaints on every status event of the
// world, and an import restarts it.
type TransferNote =
  | { kind: "none" }
  | { kind: "working"; action: "export" | "import" }
  | { kind: "saved"; file: string; bytes: number }
  | { kind: "confirm"; preview: WorldPreview }
  | { kind: "imported"; owner: string }
  | { kind: "error"; message: string };

const transfer: {
  note: TransferNote;
  busy: boolean;
  // What the world's server says it is doing, updated in place.
  phase: string;
  phaseText: Text | null;
  repaint: (() => void) | null;
  shown: TransferNote | null;
} = { note: { kind: "none" }, busy: false, phase: "", phaseText: null, repaint: null, shown: null };

// A world-transfer event from the shell: the phase line changes where it
// stands, without a repaint.
export function worldTransferPhase(phase: string): void {
  transfer.phase = phase;
  if (transfer.phaseText) transfer.phaseText.data = ` ${phase}...`;
}

function transferNote(note: TransferNote): HTMLElement[] {
  switch (note.kind) {
    case "none":
      return [];
    case "working": {
      const line = el("p", "hint memory-working");
      transfer.phaseText = document.createTextNode(` ${transfer.phase || (note.action === "export" ? "Packing your world" : "Opening the file")}...`);
      line.append(spinner(), transfer.phaseText);
      return [line, shellElement("p", "hint", "Keep the app open until this finishes.")];
    }
    case "saved":
      return [
        localizeShellComputed(el("p", "hint"), () => formatShellText("Saved to {file} ({size}).", {
          file: note.file,
          size: formatBytes(note.bytes),
        })),
        shellElement("p", "hint", "Anyone holding the file can read the campaigns in it, so keep it somewhere private."),
      ];
    case "confirm": {
      const replace = button("primary", "Replace my world", () => void commitWorld(), "upload");
      const cancel = button("secondary", "Keep my world", () => cancelImport());
      const actions = el("div", "transfer-actions");
      actions.append(replace, cancel);
      const lines = [
        shellElement("p", "", "Replace your world with this one?"),
        el("p", "hint", describePreview(note.preview)),
        shellElement("p", "hint", "Everything in your world now is replaced. It stays on this device, set aside, until your next import."),
      ];
      if (isGameShowing()) {
        replace.disabled = true;
        lines.push(shellElement("p", "hint warn", "Leave the table first: the world restarts to take the new one in."));
      }
      return [...lines, actions];
    }
    case "imported":
      return [
        localizeShellComputed(el("p", "hint"), () => formatShellText(
          "Your world is in place, and you play as {owner}. If it used an AI key, enter it again in Story AI.",
          { owner: note.owner },
        )),
      ];
    case "error":
      return [el("p", "error tt-shake", note.message)];
  }
}

function setTransfer(note: TransferNote, busy = false): void {
  transfer.note = note;
  transfer.busy = busy;
  if (note.kind !== "working") transfer.phaseText = null;
  transfer.repaint?.();
}

async function exportWorld(): Promise<void> {
  const exporter = window.odm.localExportWorld;
  if (!exporter || transfer.busy) return;
  transfer.phase = "";
  setTransfer({ kind: "working", action: "export" }, true);
  const result = await exporter();
  if (!result.ok) setTransfer({ kind: "error", message: result.error });
  else setTransfer(result.saved ? { kind: "saved", file: result.file, bytes: result.bytes } : { kind: "none" });
}

async function pickWorld(): Promise<void> {
  const picker = window.odm.localImportPick;
  if (!picker || transfer.busy) return;
  transfer.phase = "";
  setTransfer({ kind: "working", action: "import" }, true);
  const result = await picker();
  if (!result.ok) setTransfer({ kind: "error", message: result.error });
  else setTransfer(result.preview ? { kind: "confirm", preview: result.preview } : { kind: "none" });
}

async function commitWorld(): Promise<void> {
  const commit = window.odm.localImportCommit;
  if (!commit || transfer.busy || isGameShowing()) return;
  transfer.phase = "";
  setTransfer({ kind: "working", action: "import" }, true);
  const result = await commit();
  setTransfer(result.ok ? { kind: "imported", owner: result.owner } : { kind: "error", message: result.error });
  await refresh();
  void refreshFeed();
  if (isGameShowing() ? state.overlayName === "settings" : state.screenName === "settings") renderSettings();
}

function cancelImport(): void {
  void window.odm.localImportCancel?.();
  setTransfer({ kind: "none" });
}

function transferSection(): HTMLElement | null {
  const bridge = window.odm;
  if (!bridge.localExportWorld || !bridge.localImportPick || !bridge.localImportCommit) return null;
  if (state.local.state === "unavailable") return null;
  const { card, body } = section(
    "download",
    "Move your world",
    "AI keys and sign-ins stay behind: enter your AI key again on the new device.",
  );
  const exportButton = button("secondary", "Export world", () => void exportWorld(), "download");
  const importButton = button("secondary", "Import world", () => void pickWorld(), "upload");
  body.append(
    row("Every campaign, account, picture and narration in one file", exportButton),
    row("Replace this world with one from a file", importButton),
  );
  const status = el("div", "memory-status");
  status.setAttribute("aria-live", "polite");
  body.append(status);

  let shownNote: TransferNote | null = null;
  const paint = (): void => {
    exportButton.disabled = transfer.busy || state.local.firstRun;
    importButton.disabled = transfer.busy;
    if (shownNote === transfer.note) return;
    shownNote = transfer.note;
    const nodes = transferNote(transfer.note);
    const line = el("div", transfer.shown === transfer.note ? "memory-line settled" : "memory-line");
    transfer.shown = transfer.note;
    line.append(...nodes);
    status.replaceChildren(...(nodes.length ? [line] : []));
  };
  transfer.repaint = () => {
    if (card.isConnected) paint();
  };
  paint();
  return card;
}

// A switch in the same dress as the home screen's hide-offline toggle. It
// flips where it stands, so the knob slides across (.toggle's transition)
// instead of a repaint swapping in one that is already there.
function switchButton(initial: boolean, onChange: (next: boolean) => void): HTMLElement {
  let on = initial;
  const btn = el("button", on ? "toggle on" : "toggle");
  btn.type = "button";
  btn.setAttribute("aria-pressed", String(on));
  const label = document.createTextNode(on ? "On" : "Off");
  const track = el("span", "track");
  track.append(el("span", "knob"));
  btn.append(label, track);
  btn.addEventListener("click", () => {
    on = !on;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
    label.data = on ? "On" : "Off";
    onChange(on);
  });
  return btn;
}

// Portal mode (src/shared/portal-logic.ts). The answer is asked for on
// each paint; until it lands the row shows the default.
let portalOn: boolean | null = null;

function worldsSection(): HTMLElement | null {
  if (state.local.state === "unavailable") return null;
  if (portalOn === null) {
    void window.odm.portalMode().then((on) => {
      portalOn = on;
      if (state.screenName === "settings") renderSettings();
    });
  }
  const { card, body } = section(
    "link",
    "Visiting hosts",
    "The app draws its own screens for hosts on server 0.31.0 or newer. Older hosts open their own pages.",
  );
  const line = row(
    "If the app's own screens cannot open, load a host at least as new as this app through its bundled server. Off: the host opens its own pages.",
    switchButton(portalOn ?? true, (next) => {
      portalOn = next;
      void window.odm.setPortalMode(next);
    }),
  );
  body.append(line);
  return card;
}

// Saved sign-ins (desktop only; the phone keeps them in the Android
// Keystore). Where the computer has no keyring the app can use, the tokens
// are only scrambled: the card says so, and offers to keep sign-ins for
// this run only.
let credentials: { protection: "keyring" | "obscured" | "none"; keepSignIns: boolean } | null = null;

function signInsSection(): HTMLElement | null {
  const ask = window.odm.credentialStorage;
  if (!ask) return null;
  if (credentials === null) {
    void ask().then((answer) => {
      credentials = answer;
      if (state.screenName === "settings") renderSettings();
    });
    return null;
  }
  const { card, body } = section(
    "key",
    "Saved sign-ins",
    credentials.protection === "keyring"
      ? "Kept encrypted with this computer's keyring."
      : "This computer has no keyring the app can use, so saved sign-ins are only scrambled, not encrypted: anyone who can read your files could use them.",
  );
  body.append(
    row(
      "Stay signed in to servers after the app closes. Your own world and room-code accounts stay signed in either way.",
      switchButton(credentials.keepSignIns, (next) => {
        if (credentials) credentials.keepSignIns = next;
        void window.odm.setKeepSignIns?.(next);
      }),
    ),
  );
  return card;
}

// Troubleshooting: the server files the app unpacked for the device world,
// checked against the ones it shipped with and unpacked again without
// touching anything the player made; the files cached from servers; a
// summary for a bug report; the log folder. Each row is offered only where
// the shell has the action (the phone checks nothing and keeps no log
// folder to open). The note below the rows lives outside the card like the
// transfer note: a repair restarts the world, whose status events repaint
// this screen.
type TroubleNote =
  | { kind: "none" }
  | { kind: "working"; what: string }
  | { kind: "done"; text: string }
  | { kind: "error"; message: string }
  // The reset's question, with the typed word that answers it.
  | { kind: "reset-confirm" };

const trouble: { note: TroubleNote; busy: boolean; repaint: (() => void) | null; shown: TroubleNote | null } = {
  note: { kind: "none" },
  busy: false,
  repaint: null,
  shown: null,
};

function setTrouble(note: TroubleNote, busy = false): void {
  trouble.note = note;
  trouble.busy = busy;
  trouble.repaint?.();
}

function troubleNote(note: TroubleNote): HTMLElement[] {
  switch (note.kind) {
    case "none":
      return [];
    case "working": {
      const line = el("p", "hint memory-working");
      line.append(spinner(), localizeShellComputed(el("span"), () => ` ${shellText(note.what)}...`));
      return [line];
    }
    case "done":
      return [el("p", "hint", note.text)];
    case "error":
      return [el("p", "error tt-shake", note.message)];
    case "reset-confirm": {
      const [label, field] = input("", "text");
      label.prepend(localizeShellComputed(el("span"), () => formatShellText("Type {phrase} to confirm", { phrase: RESET_PHRASE })));
      const go = button("quiet danger", "Set aside and restart", () => void resetApp(field.value), "trash");
      go.disabled = true;
      field.addEventListener("input", () => {
        go.disabled = field.value.trim() !== RESET_PHRASE;
      });
      const keep = button("secondary", "Keep everything", () => setTrouble({ kind: "none" }));
      const actions = el("div", "transfer-actions");
      actions.append(go, keep);
      return [
        shellElement("p", "", "Set aside everything this app keeps on this computer, and restart it empty?"),
        shellElement(
          "p",
          "hint",
          "Your world and its key, installed worlds, pictures and narration, saved servers and sign-ins all go. Nothing is deleted: they wait in a dated folder beside the app's data folder until you remove it yourself, and the README says how to bring them back. Local AI engines you installed stay.",
        ),
        label,
        actions,
      ];
    }
  }
}

async function resetApp(phrase: string): Promise<void> {
  const reset = window.odm.resetApp;
  if (!reset || trouble.busy || isGameShowing()) return;
  setTrouble({ kind: "working", what: "Putting your world to sleep and setting its folder aside" }, true);
  const result = await reset(phrase);
  // On success the app restarts and this screen is gone.
  if (!result.ok) setTrouble({ kind: "error", message: result.error });
}

async function checkFiles(): Promise<void> {
  const check = window.odm.localVerify;
  if (!check || trouble.busy) return;
  setTrouble({ kind: "working", what: "Reading every server file" }, true);
  const result = await check();
  if (!result.ok) {
    setTrouble({ kind: "error", message: result.error });
    return;
  }
  const report = result.report;
  if (!report) setTrouble({ kind: "done", text: "This build carries no list to check against (a development run)." });
  else if (!report.unpacked) setTrouble({ kind: "done", text: "Nothing to check yet: the server files are unpacked the first time you enter your world." });
  else if (report.missing.length + report.changed.length === 0) setTrouble({ kind: "done", text: `All ${report.listed} server files are present and intact.` });
  else setTrouble({ kind: "done", text: `Server files ${describeVerify(report)} are wrong. Repair puts them back; your campaigns, pictures and installed worlds are kept.` });
}

async function repairFiles(): Promise<void> {
  const repair = window.odm.localRepair;
  if (!repair || trouble.busy || isGameShowing()) return;
  setTrouble({ kind: "working", what: "Unpacking the server files again" }, true);
  const result = await repair();
  if (!result.ok) {
    setTrouble({ kind: "error", message: result.error });
  } else {
    const found = result.found;
    const wrong = found?.unpacked ? found.missing.length + found.changed.length : 0;
    const what = wrong
      ? `Server files ${describeVerify(found)} were wrong and are back in place.`
      : "The server files are freshly unpacked; nothing was found wrong with them before.";
    const world = result.started ? "Your world is awake again." : "Your world wakes from the new files the next time you enter it.";
    setTrouble({ kind: "done", text: `${what} ${world}` });
  }
  await refresh();
  if (isGameShowing() ? state.overlayName === "settings" : state.screenName === "settings") renderSettings();
}

async function clearCachedFiles(): Promise<void> {
  const clear = window.odm.clearCaches;
  if (!clear || trouble.busy) return;
  setTrouble({ kind: "working", what: "Clearing cached files" }, true);
  const [result] = await Promise.all([clear(), forgetSavedPictures()]);
  setTrouble(
    result.ok
      ? { kind: "done", text: "Cached files cleared." }
      : { kind: "error", message: result.error },
  );
}

async function copySummary(): Promise<void> {
  const summary = window.odm.diagnosticSummary;
  if (!summary || trouble.busy) return;
  setTrouble({ kind: "working", what: "Gathering the summary" }, true);
  const { text } = await summary();
  const copied = await copyText(text);
  setTrouble(
    copied
      ? { kind: "done", text: "Copied. Paste it into your bug report." }
      : { kind: "error", message: "The summary could not be copied." },
  );
}

function troubleshootingSection(): HTMLElement | null {
  const bridge = window.odm;
  if (state.local.state === "unavailable") return null;
  if (!bridge.localRepair && !bridge.diagnosticSummary) return null;
  const { card, body } = section(
    "refresh",
    "Troubleshooting",
    "For a world that will not wake, or an app that looks wrong after an update. Only Reset touches your campaigns, pictures, installed worlds or sign-ins.",
  );
  const buttons: HTMLButtonElement[] = [];
  let repairButton: HTMLButtonElement | null = null;
  const add = (label: string, control: HTMLButtonElement, hint = ""): void => {
    buttons.push(control);
    const line = row(label, control);
    if (hint) line.append(shellElement("p", "hint", hint));
    body.append(line);
  };
  if (bridge.localVerify) {
    add("Compare the app's server files with the ones it shipped with", button("secondary", "Check files", () => void checkFiles(), "check"));
  }
  if (bridge.localRepair) {
    repairButton = button("secondary", "Repair", () => void repairFiles(), "refresh");
    add(
      "Unpack the server files again. Your world restarts if it is awake",
      repairButton,
      isGameShowing() ? "Leave the table first: the world restarts to take the fresh files." : "",
    );
  }
  if (bridge.clearCaches) {
    add("Files the app cached from servers", button("secondary", "Clear cached files", () => void clearCachedFiles(), "trash"));
  }
  if (bridge.diagnosticSummary) {
    add(
      "A summary for a bug report. No names, keys or campaign text",
      button("secondary", "Copy summary", () => void copySummary(), "copy"),
    );
  }
  if (bridge.showLogs) {
    add("The app's log folder", button("secondary", "Show logs", () => void bridge.showLogs?.(), "scroll"));
  }
  // The one row that takes the world out of the app's hands sits last,
  // in red, held while a table is open, and asks for a typed word.
  let resetButton: HTMLButtonElement | null = null;
  if (bridge.resetApp) {
    resetButton = button("quiet danger", "Reset the app", () => setTrouble({ kind: "reset-confirm" }), "trash");
    add(
      "Start over: set everything the app keeps aside (nothing is deleted) and restart it empty",
      resetButton,
      isGameShowing() ? "Leave the table first." : "",
    );
  }
  const status = el("div", "memory-status");
  status.setAttribute("aria-live", "polite");
  body.append(status);
  const came = state.appInfo?.reset;
  if (came) {
    body.append(
      el(
        "p",
        "hint",
        `This start set your previous data aside at ${came.aside}.${came.left.length ? ` Left behind, still held open: ${came.left.join(", ")}.` : ""} Bring it back or remove it as the README says.`,
      ),
    );
  }

  let shownNote: TroubleNote | null = null;
  const paint = (): void => {
    for (const btn of buttons) btn.disabled = trouble.busy || ((btn === repairButton || btn === resetButton) && isGameShowing());
    if (shownNote === trouble.note) return;
    shownNote = trouble.note;
    const nodes = troubleNote(trouble.note);
    const line = el("div", trouble.shown === trouble.note ? "memory-line settled" : "memory-line");
    trouble.shown = trouble.note;
    line.append(...nodes);
    status.replaceChildren(...(nodes.length ? [line] : []));
  };
  trouble.repaint = () => {
    if (card.isConnected) paint();
  };
  paint();
  return card;
}

function homeSection(): HTMLElement {
  const { card, body } = section("scroll", "Title screen", "");
  body.append(row("Tables on offline hosts", offlineToggle(() => renderSettings())));
  return card;
}

function helpSection(): HTMLElement {
  const { card, body } = section("help", "Help", "");
  const actions = el("div", "transfer-actions");
  actions.append(
    button("secondary", "User guide", () => renderHelp(), "book"),
    button("secondary", "Replay tour", () => void refresh().then(() => {
      renderHome();
      startAppTour();
    }), "play"),
  );
  body.append(actions);
  return card;
}

function serversNote(): HTMLElement | null {
  if (state.servers.length === 0) return null;
  const { card, body } = section(
    "server",
    "Servers",
    "Your account, avatar and password are on each server's own Settings page, under its account menu. To forget a server or delete your account there, use the buttons beside its name in the menu.",
  );
  body.remove();
  return card;
}

function legalSection(): HTMLElement {
  const { card, body } = section("link", "Links", "");
  for (const [label, href] of [
    ["User guide online", GUIDE_URL],
    ["Privacy policy", "https://opengamemaster.com/privacy/"],
    ["Terms of service", "https://opengamemaster.com/terms/"],
  ] as const) {
    const link = el("a", "settings-link");
    link.append(shellElement("span", "", label));
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.append(icon("chevronRight"));
    body.append(link);
  }
  return card;
}

export function renderSettings(): void {
  // A status event repainting this screen keeps Troubleshooting's note; a
  // fresh visit starts without it (unless a repair is still running).
  const again = isGameShowing() ? state.overlayName === "settings" : state.screenName === "settings";
  if (!again && !trouble.busy) trouble.note = { kind: "none" };
  if (!again) {
    forgetSteamNote();
    forgetWorldMedia();
  }
  // Four everyday jobs, each under its own heading and one tap away from
  // the row at the top: what this device plays like, the world it hosts,
  // the hosts it signs in to, and help and repair (which is never asked of
  // anyone before they can play). Every card is the one it always was.
  const sections = (): (HTMLElement | null)[] => {
    const groups: Array<{ id: string; label: string; cards: (HTMLElement | null)[] }> = [
      {
        id: "settings-device",
        label: "Playing on this device",
        cards: [appearanceSection(), audioSection(), deckSection(), homeSection()],
      },
      {
        id: "settings-world",
        label: `Your world on this ${isAndroid ? "device" : "computer"}`,
        cards: [deviceSection(), worldMediaSection(), transferSection()],
      },
      {
        id: "settings-accounts",
        label: "Accounts and connections",
        cards: [signInsSection(), worldsSection(), serversNote()],
      },
      {
        id: "settings-help",
        label: "Help and maintenance",
        cards: [helpSection(), appSection(), troubleshootingSection(), legalSection()],
      },
    ];
    const shown = groups.filter((group) => group.cards.some(Boolean));
    const contents = el("nav", "settings-contents");
    localizeShellLabel(contents, "Settings sections", false);
    for (const group of shown) {
      const jump = shellElement("button", "settings-jump", group.label);
      jump.type = "button";
      jump.addEventListener("click", () => {
        const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.reducedMotion === "reduce";
        document.getElementById(group.id)?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
      });
      contents.append(jump);
    }
    return [
      intro("Settings", ""),
      contents,
      ...shown.flatMap((group) => {
        const head = el("div", "settings-group");
        head.id = group.id;
        head.append(shellElement("h2", "settings-group-title", group.label));
        return [head, ...group.cards];
      }),
    ];
  };
  // Inside a world, Settings opens over the table so the call and the
  // stream keep running; the way back is to the game, not home.
  if (isGameShowing()) {
    showOverlay("settings", backLink("Back to the game", () => closeOverlay()), ...sections());
    return;
  }
  state.screenName = "settings";
  show("mid", backLink("Home", () => renderHome()), ...sections());
}
