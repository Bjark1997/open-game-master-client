// "Share to Open Game Master" (src/shared/share-in-logic.ts): a GM shares a
// session's recording from the phone's recorder, and this sheet asks which
// campaign it is for, then opens that table on Add a session with the file
// already chosen. The sheet lies over whatever was on screen; the share is
// the GM's errand, so it waits for nothing but the copy.
import {
  LAST_SHARE_KEY,
  SHARE_DONE_KEY,
  batchProblem,
  emptyWords,
  feedCandidates,
  offersSessionUpload,
  onlyChoice,
  orderChoices,
  probeAnswer,
  shareBroughtIn,
  shareExplainer,
  shareHeading,
  shareKey,
  sharedSessionPath,
  sharedSources,
  sizeWords,
  troubleWords,
  unreadableFile,
  unreadableWords,
  type ShareChoice,
  type ShareHostTrouble,
  type ShareView,
} from "../shared/share-in-logic.js";
import type { HomeCampaign, HomeHost, SharedBatch } from "../shared/types";
import { HostClient, HostError } from "./api/host.js";
import { button, el, icon, spinner } from "./dom.js";
import { gameNavigate, handOverSharedRecordings, mountedHostId } from "./game-screen.js";
import { campaignPicture, openHost } from "./home.js";
import { renderAdd, signInTo } from "./servers.js";
import { DEVICE, refresh, refreshFeed, state } from "./state.js";

const PROBE_MS = 8_000;

let sheet: HTMLElement | null = null;
let batch: SharedBatch | null = null;
// Bumped on every new look, so an old one's answers are dropped.
let round = 0;
// A sign-in started from the sheet: the sheet comes back once it is done.
let resumeAfterSignIn = false;

export function isShareSheetOpen(): boolean {
  return sheet !== null;
}

function readLast(): string {
  try {
    return localStorage.getItem(LAST_SHARE_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveLast(key: string): void {
  try {
    localStorage.setItem(LAST_SHARE_KEY, key);
  } catch {
    // Remembered for this run only.
  }
}

// "Not now", Escape, a tap outside: the share is let go and its copy with it.
export function closeShareSheet(): boolean {
  if (!sheet) return false;
  sheet.remove();
  sheet = null;
  round += 1;
  if (batch) void window.odm.sharedRecordings?.release(batch.id);
  batch = null;
  return true;
}

function readDone(): string {
  try {
    return localStorage.getItem(SHARE_DONE_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveDone(batchId: string): void {
  try {
    if (batchId) localStorage.setItem(SHARE_DONE_KEY, batchId);
    else localStorage.removeItem(SHARE_DONE_KEY);
  } catch {
    // Not remembered: the share is offered once more at the next start.
  }
}

// Called on start, and when the shell comes back from a sign-in. A share the
// table already read whole is in: its copy is let go instead of offered
// again (one cut off before its end still is, to carry on).
export async function checkPendingShare(): Promise<void> {
  const pending = await window.odm.sharedRecordings?.pending().catch(() => null);
  if (!pending) return;
  if (shareBroughtIn(pending.id, readDone())) {
    saveDone("");
    void window.odm.sharedRecordings?.release(pending.id);
    return;
  }
  showShare(pending);
}

export function resumeShareIfWaiting(): void {
  if (!resumeAfterSignIn) return;
  resumeAfterSignIn = false;
  void checkPendingShare();
}

function hostTitle(host: HomeHost): string {
  if (host.kind === "local") return DEVICE;
  try {
    return host.name || new URL(host.origin).host;
  } catch {
    return host.name || host.origin;
  }
}

async function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), PROBE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Asks one host which of its campaigns this person may add a session to.
async function askHost(host: HomeHost, campaigns: HomeCampaign[]): Promise<{ choices: ShareChoice[]; trouble: ShareHostTrouble | null; answered: boolean }> {
  const name = hostTitle(host);
  const trouble = (kind: ShareHostTrouble["trouble"]) => ({ choices: [], trouble: { hostId: host.id, hostName: name, trouble: kind }, answered: false });
  if (host.status === "needsLogin") return trouble("signIn");
  if (host.status === "unavailable") return { choices: [], trouble: null, answered: true };
  const session = await window.odm.hostSession(host.id).catch(() => null);
  if (!session) return trouble(host.kind === "local" ? "asleep" : "signIn");
  const client = new HostClient(session);
  try {
    const capabilities = await withDeadline(client.json<unknown>("/api/capabilities"));
    if (!offersSessionUpload(capabilities)) return trouble("tooOld");
  } catch (error) {
    if (error instanceof HostError && error.status === 401) return trouble("signIn");
    return trouble(host.kind === "local" ? "asleep" : "unreachable");
  }
  const choices: ShareChoice[] = [];
  let signIn = false;
  await Promise.all(
    campaigns.map(async (campaign) => {
      let status: number | null = null;
      let canTranscribe = true;
      try {
        const body = await withDeadline(client.json<{ canTranscribe?: boolean }>(`/api/campaigns/${encodeURIComponent(campaign.id)}/session-uploads`));
        status = 200;
        canTranscribe = body?.canTranscribe !== false;
      } catch (error) {
        status = error instanceof HostError ? error.status : null;
      }
      const answer = probeAnswer(status);
      if (answer === "signIn") signIn = true;
      if (answer !== "yes") return;
      choices.push({
        hostId: host.id,
        hostName: name,
        campaignId: campaign.id,
        title: campaign.title,
        coverUrl: campaign.coverUrl,
        placeholderUrl: campaign.placeholderUrl,
        canTranscribe,
        last: false,
      });
    }),
  );
  // Most recently played first, as the home lists them.
  const order = new Map(campaigns.map((campaign, index) => [campaign.id, index]));
  choices.sort((a, b) => (order.get(a.campaignId) ?? 0) - (order.get(b.campaignId) ?? 0));
  return { choices, trouble: signIn && !choices.length ? { hostId: host.id, hostName: name, trouble: "signIn" } : null, answered: true };
}

async function look(): Promise<{ view: ShareView; hostCount: number }> {
  await refresh().catch(() => undefined);
  // A world on this device that sleeps is woken: its GM may keep the
  // campaign right here.
  const localHost = state.feed?.hosts.find((host) => host.kind === "local");
  if (localHost && localHost.status !== "online" && localHost.status !== "unavailable" && localHost.campaigns.some((campaign) => campaign.status === "active")) {
    await window.odm.localStart().catch(() => undefined);
  }
  await refreshFeed();
  const hosts = feedCandidates(state.feed).filter(({ host, campaigns }) => campaigns.length || host.status === "needsLogin");
  const answers = await Promise.all(hosts.map(({ host, campaigns }) => askHost(host, campaigns)));
  const choices = orderChoices(
    answers.flatMap((answer) => answer.choices),
    readLast(),
  );
  const troubles = answers.flatMap((answer) => (answer.trouble ? [answer.trouble] : []));
  const knownHosts = (state.feed?.hosts ?? []).filter((host) => host.status !== "unavailable").length;
  return {
    view: { choices, troubles, noneYours: !choices.length && troubles.every((trouble) => trouble.trouble !== "signIn") },
    hostCount: knownHosts,
  };
}

function go(choice: ShareChoice): void {
  if (!batch) return;
  const read = window.odm.sharedRecordings?.read;
  if (!read) return;
  const batchId = batch.id;
  handOverSharedRecordings(sharedSources(batch, read, () => saveDone(batchId)));
  saveLast(shareKey(choice.hostId, choice.campaignId));
  const path = sharedSessionPath(choice.campaignId);
  sheet?.remove();
  sheet = null;
  batch = null;
  round += 1;
  if (mountedHostId() === choice.hostId && gameNavigate(path)) return;
  const host = state.feed?.hosts.find((entry) => entry.id === choice.hostId);
  if (host) openHost(host, path, null);
}

function fileList(shared: SharedBatch): HTMLElement {
  const list = el("ul", "share-in-files");
  for (const file of shared.files.slice(0, 6)) {
    const row = el("li", "");
    row.append(icon("mic"), el("span", "share-in-file-name", file.name));
    const size = file.size >= 0 ? sizeWords(file.size) : "";
    if (size) row.append(el("span", "share-in-file-size", size));
    list.append(row);
  }
  if (shared.files.length > 6) list.append(el("li", "share-in-more", `and ${shared.files.length - 6} more`));
  return list;
}

function choiceButton(choice: ShareChoice): HTMLButtonElement {
  const btn = el("button", "share-in-choice");
  btn.type = "button";
  btn.disabled = !choice.canTranscribe;
  const thumb = el("span", "share-in-thumb");
  const host = state.feed?.hosts.find((entry) => entry.id === choice.hostId);
  const campaign = host?.campaigns.find((entry) => entry.id === choice.campaignId);
  if (campaign) {
    campaignPicture(choice.hostId, campaign, (src) => {
      thumb.style.backgroundImage = `url("${src.replace(/"/g, "%22")}")`;
      thumb.classList.add("painted");
    });
  }
  const words = el("span", "share-in-words");
  words.append(el("span", "share-in-title", choice.title));
  const line = choice.canTranscribe
    ? choice.last
      ? `${choice.hostName} · last time`
      : choice.hostName
    : `${choice.hostName} · cannot turn speech into text yet: an admin installs it under Admin > Speech`;
  words.append(el("span", "share-in-host", line));
  btn.append(thumb, words);
  if (choice.canTranscribe) btn.append(icon("upload"));
  btn.addEventListener("click", () => go(choice));
  return btn;
}

function paint(body: HTMLElement, shared: SharedBatch, result: { view: ShareView; hostCount: number } | null): void {
  body.replaceChildren();
  const problem = batchProblem(shared) || (shared.state === "ready" ? (unreadableFile(shared) ? unreadableWords(unreadableFile(shared)) : "") : "");
  if (problem) {
    body.append(el("p", "share-in-problem", problem));
    return;
  }
  if (shared.tooMany) body.append(el("p", "share-in-note", "Only the first 16 came in: a session has at most 16 tracks."));
  if (shared.state === "copying" || !result) {
    const waiting = el("p", "share-in-waiting");
    waiting.setAttribute("role", "status");
    waiting.append(spinner(), document.createTextNode(shared.state === "copying" ? "Getting the recording ready…" : "Finding your campaigns…"));
    body.append(waiting);
    return;
  }
  const { view, hostCount } = result;
  if (view.choices.length) {
    body.append(el("p", "share-in-ask", view.choices.length === 1 ? "Your campaign:" : "Which campaign is it for?"));
    const list = el("div", "share-in-list stagger");
    for (const choice of view.choices) list.append(choiceButton(choice));
    body.append(list);
  } else {
    body.append(el("p", "share-in-empty", emptyWords(view, hostCount)));
    if (hostCount === 0) body.append(button("secondary", "Add a server", () => {
      closeShareSheet();
      renderAdd("");
    }, "plus"));
  }
  for (const trouble of view.troubles) {
    const row = el("div", "share-in-trouble");
    row.append(el("p", "", troubleWords(trouble)));
    if (trouble.trouble === "signIn") {
      const server = state.servers.find((entry) => entry.id === trouble.hostId);
      if (server) {
        row.append(button("secondary", "Sign in", () => {
          resumeAfterSignIn = true;
          sheet?.remove();
          sheet = null;
          void signInTo(server.origin, server.username);
        }));
      }
    }
    body.append(row);
  }
}

// Shows the sheet for a share, or brings an open one up to date (its copy
// finished, or failed).
export function showShare(next: SharedBatch): void {
  const same = batch?.id === next.id && sheet !== null;
  batch = next;
  if (!same) {
    sheet?.remove();
    round += 1;
    const scrim = el("div", "update-popup-scrim share-in-scrim");
    scrim.setAttribute("role", "dialog");
    scrim.setAttribute("aria-modal", "true");
    scrim.setAttribute("aria-labelledby", "share-in-heading");
    scrim.dataset.shareIn = "";
    const card = el("section", "update-popup card ornate share-in");
    const heading = el("h2", "", shareHeading(next));
    heading.id = "share-in-heading";
    card.append(el("p", "eyebrow", "Add a session"), heading, fileList(next), el("p", "sub", shareExplainer(next)));
    const body = el("div", "share-in-body");
    body.setAttribute("aria-live", "polite");
    card.append(body);
    const actions = el("div", "update-popup-actions");
    const later = button("quiet", "Not now", () => closeShareSheet());
    actions.append(later);
    card.append(actions);
    scrim.append(card);
    scrim.addEventListener("click", (event) => {
      if (event.target === scrim) closeShareSheet();
    });
    sheet = scrim;
    document.body.append(scrim);
    later.focus();
  }
  const body = sheet?.querySelector<HTMLElement>(".share-in-body");
  const files = sheet?.querySelector<HTMLElement>(".share-in-files");
  if (files) files.replaceWith(fileList(next));
  if (!body) return;
  paint(body, next, null);
  if (next.state !== "ready" || batchProblem(next) || unreadableFile(next)) return;
  const mine = round;
  void look().then((result) => {
    if (mine !== round || !batch || !sheet) return;
    // One campaign that can take it: straight there.
    const only = onlyChoice(result.view);
    if (only && !result.view.troubles.length) {
      go(only);
      return;
    }
    paint(body, batch, result);
  });
}
