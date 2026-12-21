// Recordings shared to the app (android/.../SharedRecordings.java and
// ShareInPlugin.java), as the shell bridge offers them: the newest share,
// its files read in pieces, and a share event for the shell UI
// (src/renderer/share-in.ts). Kept free of Capacitor so the tests drive it
// with a fake plugin; bridge.ts wires the real one.
import type { SharedBatch, SharedRecordingFile } from "../../src/shared/types";

export interface Handle {
  remove(): Promise<void>;
}

export interface ShareInPlugin {
  pending(): Promise<{ batch: unknown }>;
  read(options: { batch: string; index: number; offset: number; length: number }): Promise<{ data: string }>;
  release(options: { batch: string }): Promise<void>;
  addListener(event: "shared", listener: (event: { batch: unknown }) => void): Promise<Handle>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

// The plugin's answer, checked: anything malformed reads as no share.
export function parseBatch(raw: unknown): SharedBatch | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const id = text(value.id);
  const state = value.state === "ready" || value.state === "failed" || value.state === "copying" ? value.state : null;
  if (!id || !state || !Array.isArray(value.files)) return null;
  const files: SharedRecordingFile[] = [];
  for (const entry of value.files as unknown[]) {
    if (!entry || typeof entry !== "object") continue;
    const file = entry as Record<string, unknown>;
    const name = text(file.name);
    if (!name) continue;
    files.push({
      index: count(file.index),
      name,
      mime: text(file.mime),
      size: typeof file.size === "number" && Number.isFinite(file.size) ? file.size : -1,
      lastModified: count(file.lastModified),
    });
  }
  return {
    id,
    state,
    ...(text(value.error) ? { error: text(value.error) } : {}),
    tooMany: value.tooMany === true,
    files,
  };
}

export function base64Bytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export interface ShareIn {
  pending(): Promise<SharedBatch | null>;
  read(batchId: string, index: number, offset: number, length: number): Promise<Uint8Array>;
  release(batchId: string): Promise<void>;
}

// onShared hears every change to the newest share: one arriving, its copy
// done, or failed.
export function createShareIn(plugin: ShareInPlugin, onShared: (batch: SharedBatch) => void): ShareIn {
  void plugin
    .addListener("shared", (event) => {
      const batch = parseBatch(event?.batch);
      if (batch) onShared(batch);
    })
    .catch(() => undefined);
  return {
    async pending() {
      try {
        return parseBatch((await plugin.pending()).batch);
      } catch {
        return null;
      }
    },
    async read(batchId, index, offset, length) {
      const { data } = await plugin.read({ batch: batchId, index, offset, length });
      return base64Bytes(data);
    },
    async release(batchId) {
      await plugin.release({ batch: batchId }).catch(() => undefined);
    },
  };
}
