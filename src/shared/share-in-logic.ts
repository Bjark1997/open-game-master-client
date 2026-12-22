import type { HomeCampaign, HomeFeed, HomeHost, SharedBatch } from "./types";

// "Share to Open Game Master": a GM records a session with the phone's own
// recorder, shares the file (or several tracks, or a recording bot's zip)
// to the app, picks the campaign, and the table opens on Add a session with
// the file already chosen (the server's AddSessionDialog, through
// odmShell.takeSharedRecordings). This is the part both shells could share:
// which campaigns may take a session, what each host's answers mean, which
// campaign comes first, and the plain sentence for every way it can stop.
// Pure; the renderer (src/renderer/share-in.ts) draws it.

// The path a campaign opens at so its table opens the dialog with the
// shared files (the server's AddSessionLink reads ?addSession=shared).
export function sharedSessionPath(campaignId: string): string {
  return `/campaigns/${encodeURIComponent(campaignId)}?addSession=shared`;
}

export const LAST_SHARE_KEY = "odm.share.lastCampaign";

export function shareKey(hostId: string, campaignId: string): string {
  return `${hostId}\n${campaignId}`;
}

// The campaigns worth asking about. Only a running campaign takes a
// session, and a campaign a person runs is the GM's to add to: a seat
// known not to be the GM's is left out there. Where the AI tells the
// story, the party lead adds sessions, which the list does not say, so
// those are asked (and the GM seat is never assumed from ownership alone).
export function shareCandidates(host: HomeHost): HomeCampaign[] {
  return host.campaigns.filter((campaign) => {
    if (campaign.status !== "active") return false;
    if (campaign.dmMode === "ai") return true;
    return campaign.dmSeat !== false;
  });
}

// What one campaign's GET /api/campaigns/:id/session-uploads said.
export type ProbeAnswer = "yes" | "notYours" | "signIn" | "unreachable";

export function probeAnswer(status: number | null): ProbeAnswer {
  if (status === null) return "unreachable";
  if (status >= 200 && status < 300) return "yes";
  if (status === 401) return "signIn";
  if (status === 403 || status === 404 || status === 400) return "notYours";
  return "unreachable";
}

// Whether a host says it takes sessions brought in (SERVER_FEATURES
// sessionUpload, from GET /api/capabilities). A host that does not say is
// older than the feature.
export function offersSessionUpload(capabilities: unknown): boolean {
  const features = (capabilities as { features?: Record<string, unknown> } | null)?.features;
  return features?.sessionUpload === true;
}

export interface ShareChoice {
  hostId: string;
  hostName: string;
  campaignId: string;
  title: string;
  coverUrl: string | null;
  placeholderUrl: string | null;
  // False where the server cannot turn speech into text yet: the choice is
  // shown with that said, and not offered.
  canTranscribe: boolean;
  last: boolean;
}

// Why a host offers nothing, said once per host.
export type HostTrouble = "signIn" | "tooOld" | "unreachable" | "asleep";

export interface ShareHostTrouble {
  hostId: string;
  hostName: string;
  trouble: HostTrouble;
}

export interface ShareView {
  choices: ShareChoice[];
  troubles: ShareHostTrouble[];
  // True when every host answered and none has a campaign this person
  // may add a session to.
  noneYours: boolean;
}

// The last campaign used comes first, then the rest as the home lists them
// (hosts in the order the player last used them, campaigns most recently
// played first).
export function orderChoices(choices: ShareChoice[], lastKey: string): ShareChoice[] {
  const marked = choices.map((choice) => ({ ...choice, last: shareKey(choice.hostId, choice.campaignId) === lastKey }));
  return [...marked.filter((choice) => choice.last), ...marked.filter((choice) => !choice.last)];
}

// The one choice to open without asking: there is exactly one campaign
// that can take it.
export function onlyChoice(view: ShareView): ShareChoice | null {
  const open = view.choices.filter((choice) => choice.canTranscribe);
  return view.choices.length === 1 && open.length === 1 ? (open[0] ?? null) : null;
}

export function sizeWords(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// The sheet's heading for what was shared.
export function shareHeading(batch: Pick<SharedBatch, "files">): string {
  const count = batch.files.length;
  if (count === 1 && /\.zip$/i.test(batch.files[0]?.name ?? "")) return "Bring these tracks into a campaign";
  return count === 1 ? "Bring this recording into a campaign" : `Bring these ${count} recordings into a campaign`;
}

// The line under the files: what happens to them.
export function shareExplainer(batch: Pick<SharedBatch, "files">): string {
  if (batch.files.length > 1) {
    return "They come in as one session, each recording one person's track. The campaign's story is written from them.";
  }
  return "It comes in as a session: written down on the server, then the campaign's story is written from it.";
}

export function troubleWords(trouble: ShareHostTrouble): string {
  switch (trouble.trouble) {
    case "signIn":
      return `Sign in to ${trouble.hostName} to bring it in there.`;
    case "tooOld":
      return `${trouble.hostName} runs an older Open Game Master that cannot take recordings yet.`;
    case "asleep":
      return `${trouble.hostName} is asleep. Open it once, then share again.`;
    default:
      return `${trouble.hostName} is not answering right now.`;
  }
}

// The sheet's last word when nothing can take the files.
export function emptyWords(view: ShareView, hostCount: number): string {
  if (hostCount === 0) return "Add the server your campaign is on, sign in, then share the recording again.";
  if (view.noneYours) {
    return "None of your campaigns takes a session from you. A campaign's GM adds its sessions, or its party lead where the AI tells the story, once the campaign has started.";
  }
  return "No campaign can take it right now.";
}

// The words for a share that could not be read, or was cut short.
export function batchProblem(batch: SharedBatch): string {
  if (batch.state === "failed") return batch.error || "The recording could not be read from the app that shared it.";
  if (!batch.files.length) return "Nothing came with the share. Share the recording file itself, not a link to it.";
  return "";
}

// The candidates of the whole feed, host by host, for the renderer to ask.
export function feedCandidates(feed: HomeFeed | null): Array<{ host: HomeHost; campaigns: HomeCampaign[] }> {
  return (feed?.hosts ?? []).map((host) => ({ host, campaigns: shareCandidates(host) }));
}

// A shared file as the page's Add a session dialog reads it (the server's
// ShellSharedRecording): named, sized, and cut a piece at a time from the
// app's copy, a few megabytes per trip over the bridge.
export interface SharedSource {
  name: string;
  size: number;
  lastModified: number;
  slice(start: number, end: number): Promise<Blob>;
}

export const SHARE_READ_BYTES = 2 * 1024 * 1024;

// The share whose files the table has read to their ends, kept across runs.
// The app's copy of a share outlives the run (an upload Android cut off
// carries on from it), and nothing tells the shell an upload finished, so
// without this every start for two days offered the same recording again,
// and with one campaign opened its table and sent it a second time.
export const SHARE_DONE_KEY = "odm.share.broughtIn";

export function shareBroughtIn(pendingId: string, doneId: string): boolean {
  return doneId !== "" && pendingId === doneId;
}

// onAllRead is told once, when every file has been read to its end: the
// table has taken the whole share.
export function sharedSources(
  batch: SharedBatch,
  read: (batchId: string, index: number, offset: number, length: number) => Promise<Uint8Array>,
  onAllRead?: () => void,
): SharedSource[] {
  const reached = batch.files.map(() => 0);
  let told = false;
  const readTo = (position: number, end: number): void => {
    reached[position] = Math.max(reached[position] ?? 0, end);
    if (told || !onAllRead) return;
    if (batch.files.every((file, at) => (reached[at] ?? 0) >= file.size)) {
      told = true;
      onAllRead();
    }
  };
  return batch.files.map((file, position) => ({
    name: file.name,
    size: file.size,
    lastModified: file.lastModified,
    async slice(start: number, end: number): Promise<Blob> {
      const from = Math.max(0, Math.min(file.size, start));
      const to = Math.max(from, Math.min(file.size, end));
      const parts: Uint8Array[] = [];
      for (let at = from; at < to; ) {
        const bytes = await read(batch.id, file.index, at, Math.min(SHARE_READ_BYTES, to - at));
        if (!bytes.length) throw new Error(`${file.name} ended sooner than it said.`);
        parts.push(bytes);
        at += bytes.length;
      }
      readTo(position, to);
      return new Blob(parts as unknown as ConstructorParameters<typeof Blob>[0]);
    },
  }));
}

// The endings the server reads (its src/lib/session-upload/
// audio-format-logic.ts, AUDIO_EXTENSIONS, and a zip). A phone recorder
// set to AMR or 3GP makes files the server cannot read; that is said here,
// before a campaign is picked, rather than after an upload.
const READABLE = /\.(mp3|m4a|mp4|aac|wav|ogg|oga|opus|webm|flac|zip)$/i;

export function unreadableFile(batch: Pick<SharedBatch, "files">): string {
  return batch.files.find((file) => !READABLE.test(file.name))?.name ?? "";
}

export function unreadableWords(name: string): string {
  return `${name} is in a format Open Game Master cannot read. Set the recorder to save MP3 or M4A, or share an MP3, M4A, WAV, OGG, OPUS, WEBM or FLAC file.`;
}
