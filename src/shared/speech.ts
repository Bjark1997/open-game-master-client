import { formatCopy } from "./format-copy.js";
import type { LocalSpeechStatus } from "./types";

// GET/POST /api/admin/speech on the device world, read defensively: a world
// older than the built-in engine answers 404 (handled by the caller) and a
// newer one may add fields.
const STATES = new Set(["idle", "installing", "ready", "error"]);
const ENGINES = new Set(["whisper", "builtin", "openai", "none"]);

export function speechStatusFrom(body: unknown): LocalSpeechStatus {
  const root = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const builtin = (root.builtin && typeof root.builtin === "object" ? root.builtin : {}) as Record<string, unknown>;
  const status = String(builtin.status ?? "idle");
  const active = String(root.active ?? "none");
  const progress = Number(builtin.progress);
  return {
    installed: builtin.installed === true,
    status: (STATES.has(status) ? status : "idle") as LocalSpeechStatus["status"],
    progress: Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0,
    error: String(builtin.error ?? ""),
    downloadMb: Number(builtin.downloadMb) > 0 ? Number(builtin.downloadMb) : 76,
    active: (ENGINES.has(active) ? active : "none") as LocalSpeechStatus["active"],
  };
}

// The one line the card says about what dictation uses now.
export function speechSummary(status: LocalSpeechStatus, format = formatCopy): string {
  if (status.status === "installing") {
    return format("Downloading Whisper: {progress}%.", { progress: Math.round(status.progress * 100) });
  }
  if (status.status === "error") {
    return format("The download failed: {error}.", { error: status.error || format("no reason given", {}) });
  }
  switch (status.active) {
    case "builtin":
      return format("Installed. Dictation in your world writes down what you say, on this computer.", {});
    case "whisper":
      return format("A Whisper service on this computer already writes down what you say.", {});
    case "openai":
      return format("Dictation goes to OpenAI on your key. Install this ({size} MB) to keep it free and on this computer.", { size: status.downloadMb });
    default:
      return format("Not installed. Speak summaries and notes instead of typing them: a {size} MB download, runs on this computer.", { size: status.downloadMb });
  }
}
