import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { GpuInfo, HardwareInfo, LocalAiStatus, LocalAiTier } from "../../shared/types";
import {
  catalogEntry,
  presetFor,
  sizeTiers,
  utilityFits,
  utilityPresetSection,
  UTILITY_ENTRY,
  type CatalogEntry,
} from "./catalog";
import { ComfyManager } from "./comfy";
import { downloadVerified, ensureDiskSpace, fetchHfSha256 } from "./download";
import {
  buildNumber,
  describeEngine,
  engineCurrent,
  engineEnv,
  enginePlan,
  engineSupported,
  fetchLatestRelease,
  findServer,
  installEngine,
  listDevices,
  pickDevice,
  planDownloadMb,
  readEngine,
  sameBackend,
  vulkanPlan,
  type EnginePlan,
  type EngineRelease,
} from "./engine";
import { scanHardware } from "./hardware";
import { openLog } from "../log-files";

// Installs and runs the local AI: llama.cpp's latest stable build plus one
// curated model, laid out under userData/local-ai. The server preset is regenerated
// at every start so a hardware change (new GPU, more RAM) re-tunes the
// offload without a reinstall. Port 8001 is the ODM server's built-in
// default for local text AI; if something is already serving there (a
// self-managed llama-server), this manager leaves it alone and uses it.

const PORT = 8001;
const ORIGIN = `http://127.0.0.1:${PORT}`;
// What the ODM server is pointed at (wiring.ts), for status and summaries.
export const LOCAL_AI_ENDPOINT = `${ORIGIN}/v1`;

// A llama-server that was answering and then exited (a driver fault, out of
// memory, killed from outside) is started again after these delays, one per
// exit; more exits than delays inside CRASH_WINDOW_MS and the manager stops
// trying and says so, until Story AI asks for a start.
const RESTART_DELAYS_MS = [2_000, 5_000, 15_000];
const CRASH_WINDOW_MS = 10 * 60_000;

export interface LocalAiTuning {
  restartDelaysMs?: number[];
  // Where llama.cpp's latest release is looked up; tests pass their own.
  latestRelease?: () => Promise<EngineRelease>;
}

// How long a looked-up release stands before GitHub is asked again.
const RELEASE_MAX_AGE_MS = 24 * 60 * 60_000;

// What Qwen4's saved prompts come to on disk, beside its files.
const SLOTS_GB = 3;

interface InstallState {
  tierId: string;
  file: string;
  // "" when the memory budget could not cover the summaries model too.
  utilityFile: string;
  llamaTag: string;
}

export class LocalAiManager {
  private child: ChildProcess | null = null;
  private busy: LocalAiStatus["busy"] = "";
  private progress: LocalAiStatus["progress"] = null;
  private error = "";
  private externalServer = false;
  private ready = false;
  // One start at a time: a second caller (install done, then the world
  // entered) joins the start under way instead of racing it for the port.
  private startPromise: Promise<void> | null = null;
  private crashes: number[] = [];
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly restartDelays: number[];
  private readonly latestRelease: () => Promise<EngineRelease>;
  private hardware: HardwareInfo | null = null;
  // Where the last start put the model, for the status line.
  private engineWhere = "";
  private readonly listeners = new Set<() => void>();
  readonly comfy: ComfyManager;

  constructor(
    private readonly rootDir: string,
    tuning: LocalAiTuning = {},
  ) {
    this.restartDelays = tuning.restartDelaysMs ?? RESTART_DELAYS_MS;
    this.latestRelease = tuning.latestRelease ?? (() => fetchLatestRelease());
    this.comfy = new ComfyManager(path.join(rootDir, "comfy"), () => this.emit());
  }

  private get binDir(): string {
    return path.join(this.rootDir, "bin");
  }
  private get modelsDir(): string {
    return path.join(this.rootDir, "models");
  }
  // The prompts the story model has read, saved by llama-server (about a
  // gigabyte each, a handful at most) and worth nothing to another model.
  private get slotsDir(): string {
    return path.join(this.rootDir, "slots");
  }
  private get stateFile(): string {
    return path.join(this.rootDir, "state.json");
  }
  private get releaseFile(): string {
    return path.join(this.rootDir, "engine-release.json");
  }
  private get presetFile(): string {
    return path.join(this.rootDir, "models.ini");
  }
  private get logFile(): string {
    return path.join(this.rootDir, "llama-server.log");
  }
  // The graphics card the player picked on the storyteller screen.
  private get gpuFile(): string {
    return path.join(this.rootDir, "gpu.json");
  }

  private gpuChoice(): string {
    try {
      const id = (JSON.parse(fs.readFileSync(this.gpuFile, "utf8")) as { gpuId?: unknown }).gpuId;
      return typeof id === "string" ? id : "";
    } catch {
      return "";
    }
  }

  private async currentHardware(): Promise<HardwareInfo> {
    this.hardware ??= await scanHardware(this.gpuChoice());
    return this.hardware;
  }

  private static selectedGpu(hardware: HardwareInfo): GpuInfo | null {
    return hardware.gpus?.find((gpu) => gpu.id === hardware.gpuId) ?? null;
  }

  private plan(hardware: HardwareInfo, release: EngineRelease): EnginePlan | null {
    return enginePlan(process.platform, process.arch, LocalAiManager.selectedGpu(hardware), release);
  }

  // llama.cpp's latest stable release, as GitHub last named it: asked again
  // once a day, and a failed lookup falls back on the last answer, then on
  // null (the installed engine carries on).
  private async release(): Promise<EngineRelease | null> {
    const saved = this.savedRelease();
    const known = saved?.release?.tag && saved.release.assets ? saved.release : null;
    if (known && Date.now() - (saved?.checkedAt ?? 0) < RELEASE_MAX_AGE_MS) return known;
    try {
      const release = await this.latestRelease();
      fs.mkdirSync(this.rootDir, { recursive: true });
      fs.writeFileSync(this.releaseFile, JSON.stringify({ checkedAt: Date.now(), release }));
      return release;
    } catch (err) {
      console.warn("[local-ai] could not look up llama.cpp's latest release:", err instanceof Error ? err.message : err);
      return known;
    }
  }

  private savedRelease(): { checkedAt?: number; release?: EngineRelease } | null {
    try {
      return JSON.parse(fs.readFileSync(this.releaseFile, "utf8")) as { checkedAt?: number; release?: EngineRelease };
    } catch {
      return null;
    }
  }

  private installedEngine(legacyTag: string) {
    return this.llamaServerPath() ? readEngine(this.binDir, legacyTag, process.platform) : null;
  }

  onStatus(listener: () => void): void {
    this.listeners.add(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private setProgress(label: string, percent: number): void {
    this.progress = { label, percent: Math.max(0, Math.min(100, Math.round(percent))) };
    this.emit();
  }

  private state(): InstallState | null {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, "utf8")) as InstallState;
      const parts = catalogEntry(parsed?.tierId ?? "")?.parts ?? [];
      if (
        parsed?.tierId &&
        fs.existsSync(path.join(this.modelsDir, parsed.file)) &&
        parts.every((part) => fs.existsSync(path.join(this.modelsDir, part.file)))
      ) {
        // Pre-utility installs lack the field; a missing file means missing.
        if (
          !parsed.utilityFile ||
          !fs.existsSync(path.join(this.modelsDir, parsed.utilityFile))
        ) {
          parsed.utilityFile = "";
        }
        return parsed;
      }
    } catch {
      // Not installed.
    }
    return null;
  }

  status(): LocalAiStatus {
    const state = this.state();
    return {
      supported: engineSupported(process.platform, process.arch),
      installedTierId: state?.tierId ?? "",
      installedLabel: state ? (catalogEntry(state.tierId)?.label ?? "") : "",
      utilityInstalled: Boolean(state?.utilityFile),
      running: this.externalServer || (this.ready && this.child !== null && this.child.exitCode === null),
      external: this.externalServer,
      endpoint: LOCAL_AI_ENDPOINT,
      engine: state ? describeEngine(readEngine(this.binDir, state.llamaTag, process.platform), this.engineWhere) : "",
      busy: this.busy,
      progress: this.progress,
      error: this.error,
      comfy: this.comfy.status(),
    };
  }

  // gpuId is the player's pick of graphics card, kept for every later scan,
  // install and start; undefined keeps the last pick.
  async scan(gpuId?: string): Promise<{ hardware: HardwareInfo; tiers: LocalAiTier[] }> {
    if (gpuId !== undefined) {
      fs.mkdirSync(this.rootDir, { recursive: true });
      fs.writeFileSync(this.gpuFile, JSON.stringify({ gpuId }));
    }
    this.hardware = await scanHardware(this.gpuChoice());
    return {
      hardware: this.hardware,
      tiers: sizeTiers(this.hardware, this.state()?.tierId ?? ""),
    };
  }

  private llamaServerPath(): string | null {
    return findServer(this.binDir, process.platform);
  }

  // The catalog GGUFs live on Hugging Face, whose tree API publishes each
  // LFS file's sha256; it is looked up first and verified while streaming.
  // A split model's further files go beside the first, each verified the
  // same way; progress runs across all of them by size.
  private async downloadModel(entry: CatalogEntry, target: string): Promise<void> {
    const label = `Downloading ${entry.label} (${entry.sizeGb} GB)`;
    this.setProgress(label, 0);
    const parts = entry.parts ?? [];
    const firstGb = Math.max(0.1, entry.sizeGb - parts.reduce((sum, part) => sum + part.sizeGb, 0));
    const files = [
      { url: entry.url, target, sizeGb: firstGb },
      ...parts.map((part) => ({ url: part.url, target: path.join(path.dirname(target), part.file), sizeGb: part.sizeGb })),
    ];
    const total = files.reduce((sum, file) => sum + file.sizeGb, 0);
    let done = 0;
    for (const file of files) {
      if (!fs.existsSync(file.target)) {
        const sha256 = await fetchHfSha256(file.url);
        await downloadVerified(file.url, file.target, {
          kind: "gguf",
          sha256,
          onProgress: (percent) => this.setProgress(label, ((done + (file.sizeGb * percent) / 100) / total) * 100),
        });
      }
      done += file.sizeGb;
    }
  }

  // Whether every file of the model is on disk.
  private modelPresent(entry: CatalogEntry): boolean {
    return [entry.file, ...(entry.parts ?? []).map((part) => part.file)].every((file) =>
      fs.existsSync(path.join(this.modelsDir, file)),
    );
  }

  // The llama.cpp build for the card the local AI runs on (engine.ts):
  // the latest stable release's, replaced when a newer one is out or the
  // card changed kind. With GitHub out of reach the installed engine carries
  // on, unless the model needs a newer build than it is.
  private async ensureLlama(hardware: HardwareInfo, entry: CatalogEntry | null, release: EngineRelease | null): Promise<void> {
    const installed = this.installedEngine(this.state()?.llamaTag ?? "");
    if (!release) {
      if (installed && buildNumber(installed.tag) >= (entry?.minBuild ?? 0)) return;
      throw new Error(
        installed
          ? `${entry?.label ?? "This model"} needs a newer llama.cpp than the installed ${installed.tag}, and its latest release could not be looked up on GitHub. Check the connection and try again.`
          : "llama.cpp's latest release could not be looked up on GitHub, so the AI engine was not installed. Check the connection and try again.",
      );
    }
    const plan = this.plan(hardware, release);
    if (!plan) throw new Error("Local AI is not supported on this platform yet.");
    if (installed && engineCurrent(installed, plan)) return;
    await installEngine({
      platform: process.platform,
      rootDir: this.rootDir,
      binDir: this.binDir,
      plan,
      fallback: vulkanPlan(process.platform, process.arch, release),
      onProgress: (label, percent) => this.setProgress(label, percent),
    });
  }

  // GB of free disk an engine install wants: the archives plus what they
  // unpack to (the CUDA runtime roughly doubles).
  private engineDiskGb(hardware: HardwareInfo, release: EngineRelease | null): number {
    const plan = release ? this.plan(hardware, release) : null;
    const installed = this.installedEngine(this.state()?.llamaTag ?? "");
    if (!plan || (installed && engineCurrent(installed, plan))) return 0.5;
    return Math.max(1, (planDownloadMb(plan) * 3) / 1024);
  }

  async install(tierId: string): Promise<void> {
    if (this.busy) throw new Error("An install is already in progress.");
    const entry = catalogEntry(tierId);
    if (!entry) throw new Error("Unknown model choice.");
    this.busy = "downloading";
    this.error = "";
    this.emit();
    try {
      await this.stopServer();
      const hardware = await this.currentHardware();
      const wantUtility = utilityFits(entry, hardware);
      const modelPath = path.join(this.modelsDir, entry.file);
      const utilityPath = path.join(this.modelsDir, UTILITY_ENTRY.file);
      const release = await this.release();
      // Check free space before the first byte, not 38 GB into the stream.
      let neededGb = this.engineDiskGb(hardware, release);
      if (!this.modelPresent(entry)) neededGb += entry.sizeGb + (entry.family === "qwen4" ? SLOTS_GB : 0);
      if (wantUtility && !fs.existsSync(utilityPath)) neededGb += UTILITY_ENTRY.sizeGb;
      await ensureDiskSpace(this.rootDir, neededGb);
      await this.ensureLlama(hardware, entry, release);
      if (!this.modelPresent(entry)) {
        await this.downloadModel(entry, modelPath);
      }
      if (wantUtility && !fs.existsSync(utilityPath)) {
        await this.downloadModel(UTILITY_ENTRY, utilityPath);
      }
      const before = this.state()?.file;
      const state: InstallState = {
        tierId,
        file: entry.file,
        utilityFile: wantUtility ? UTILITY_ENTRY.file : "",
        llamaTag: this.installedEngine("")?.tag ?? "",
      };
      fs.writeFileSync(this.stateFile, JSON.stringify(state, null, 2));
      // Old tiers' files are kept until a different file is fully installed,
      // then swept, so a failed upgrade never deletes the working model.
      const keep = new Set([
        entry.file,
        ...(entry.parts ?? []).map((part) => part.file),
        ...(wantUtility ? [UTILITY_ENTRY.file] : []),
      ]);
      if (before !== entry.file) {
        fs.rmSync(this.slotsDir, { recursive: true, force: true });
      }
      for (const file of fs.readdirSync(this.modelsDir)) {
        if (!keep.has(file) && file.endsWith(".gguf")) {
          fs.rmSync(path.join(this.modelsDir, file), { force: true });
        }
      }
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.busy = "";
      this.progress = null;
      this.emit();
    }
  }

  // The model alias the ODM server should be configured to request.
  installedAlias(): string {
    const state = this.state();
    return state ? (catalogEntry(state.tierId)?.alias ?? "") : "";
  }

  // "" when the utility model did not fit; callers fall back to the story alias.
  installedUtilityAlias(): string {
    return this.state()?.utilityFile ? UTILITY_ENTRY.alias : "";
  }

  // llama-server's own health: 200 once it is up. Started with a models
  // preset it answers at once and loads a model on its first request, so
  // this is the "listening" signal the start below waits for.
  private async answersHealth(): Promise<boolean> {
    try {
      const response = await fetch(`${ORIGIN}/health`, { signal: AbortSignal.timeout(1500) });
      return response.ok;
    } catch {
      return false;
    }
  }

  // Whether what listens on the port is a model server at all: one that
  // lists its models on the OpenAI-compatible route, as the ODM server asks
  // for them. Any answer used to count, so a stray program on 8001 saying
  // 404 was adopted as the AI and the real one never started.
  private async compatibleServerAt(): Promise<boolean> {
    try {
      const response = await fetch(`${ORIGIN}/v1/models`, { signal: AbortSignal.timeout(1500) });
      if (!response.ok) return false;
      const body = (await response.json().catch(() => null)) as { data?: unknown; models?: unknown } | null;
      return Array.isArray(body?.data) || Array.isArray(body?.models);
    } catch {
      return false;
    }
  }

  start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.doStart().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async doStart(): Promise<void> {
    const state = this.state();
    if (!state || (this.child && this.child.exitCode === null)) return;
    // Asked again, so what was adopted last time is checked again.
    this.externalServer = false;
    if (await this.compatibleServerAt()) {
      // Someone already runs an AI server here (a hand-managed llama-server,
      // Ollama behind a proxy). Theirs wins; nothing to manage.
      this.externalServer = true;
      this.error = "";
      this.emit();
      return;
    }
    const entry = catalogEntry(state.tierId);
    // What the engine check found to say, kept on the status past the start.
    const engineNote = entry && this.llamaServerPath() ? await this.updateEngine(entry, state.llamaTag) : "";
    const bin = this.llamaServerPath();
    if (!entry || !bin) {
      // Installed by the state file's word, but not runnable: say so where
      // the player looks (Story AI, the troubleshooting summary) instead of
      // leaving the world to find a refused connection on its first turn.
      this.error = !entry
        ? `The installed model (${state.tierId}) is not in this version's catalog. Install the story model again from Story AI.`
        : "The AI engine (llama-server) is missing from this install. Install the story model again from Story AI to put it back.";
      this.emit();
      throw new Error(this.error);
    }
    this.busy = "starting";
    this.emit();
    try {
      const hardware = await this.currentHardware();
      const device = await this.deviceFor(hardware, bin, state.llamaTag);
      fs.mkdirSync(this.slotsDir, { recursive: true });
      fs.writeFileSync(
        this.presetFile,
        presetFor(entry, path.join(this.modelsDir, entry.file), hardware, device, this.slotsDir) +
          (state.utilityFile
            ? utilityPresetSection(path.join(this.modelsDir, state.utilityFile), device, hardware.unifiedMemory)
            : ""),
      );
      const log = openLog(this.logFile);
      const child = spawn(
        bin,
        [
          "--host",
          "127.0.0.1",
          "--port",
          String(PORT),
          "--models-preset",
          this.presetFile,
          // Two slots: the story model plus the on-demand utility model.
          "--models-max",
          "2",
        ],
        {
          stdio: ["ignore", log, log],
          env: engineEnv(bin),
        },
      );
      this.child = child;
      this.ready = false;
      let launchFailed = false;
      const launchFailure = new Promise<never>((_resolve, reject) => {
        child.once("error", (err) => {
          launchFailed = true;
          if (this.child === child) {
            this.child = null;
            this.error = `The local AI server could not start: ${err.message}`;
            this.emit();
          }
          reject(new Error(`The local AI server could not start: ${err.message}`));
        });
      });
      child.once("exit", (code, signal) => {
        // Replaced or stopped on purpose: stopServer() cleared the field first.
        if (this.child !== child) return;
        const wasReady = this.ready;
        this.child = null;
        this.ready = false;
        const why = code !== null ? `exit code ${code}` : `signal ${signal ?? "unknown"}`;
        if (!wasReady) {
          this.error = `The local AI server stopped during startup (${why}; see llama-server.log).`;
          this.emit();
          return;
        }
        this.scheduleRestart(why);
      });
      fs.closeSync(log);
      // Wait for the server process, not the model: the model loads in the
      // background and the first request simply waits for it.
      // Running means answering (#40), and a program that cannot be
      // launched at all emits error and never exit (#37): either ends the
      // wait.
      const healthy = await Promise.race([launchFailure, (async () => {
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline && child.exitCode === null && !launchFailed) {
          if (await this.answersHealth()) return true;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        return false;
      })()]);
      if (!healthy || this.child !== child || child.exitCode !== null) {
        throw new Error(child.exitCode === null
          ? "The local AI server did not become healthy in time (see llama-server.log)."
          : "The local AI server exited during startup (see llama-server.log).");
      }
      this.ready = true;
      this.error = engineNote;
    } catch (err) {
      await this.stopServer();
      this.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.busy = "";
      this.emit();
    }
  }

  // Before it starts, the engine is brought up to llama.cpp's latest stable
  // release, and one built for another kind of card (an NVIDIA card left on
  // the Vulkan-only build earlier versions installed, or a card swapped
  // since) is replaced. A failed download, or GitHub out of reach, keeps the
  // old engine: it still runs, only not as well, unless the model needs a
  // newer build, which is said where the player looks.
  private async updateEngine(entry: CatalogEntry, legacyTag: string): Promise<string> {
    const hardware = await this.currentHardware();
    const release = await this.release();
    const installed = this.installedEngine(legacyTag);
    if (!installed) return "";
    const tooOld = () => buildNumber(this.installedEngine(legacyTag)?.tag ?? "") < (entry.minBuild ?? 0);
    const tooOldNote = () =>
      tooOld()
        ? `${entry.label} needs llama.cpp b${entry.minBuild} or newer; the installed engine is ${this.installedEngine(legacyTag)?.tag ?? installed.tag}, and the update could not be ${release ? "installed" : "looked up on GitHub"}. Check the connection, then start it again from Story AI.`
        : "";
    if (!release) return tooOldNote();
    const plan = this.plan(hardware, release);
    const newer = plan !== null && buildNumber(plan.tag) > buildNumber(installed.tag);
    if (!plan || (sameBackend(installed, plan) && !newer && !tooOld())) return "";
    this.busy = "downloading";
    this.emit();
    try {
      await ensureDiskSpace(this.rootDir, this.engineDiskGb(hardware, release));
      await this.ensureLlama(hardware, entry, release);
      const state = this.state();
      const updated = this.installedEngine("");
      if (state && updated) fs.writeFileSync(this.stateFile, JSON.stringify({ ...state, llamaTag: updated.tag }, null, 2));
    } catch {
      // The installed engine carries on.
    } finally {
      this.busy = "";
      this.progress = null;
      this.emit();
    }
    return tooOldNote();
  }

  // The --device value that is the player's card, from what this engine
  // lists; "" leaves the choice to llama.cpp. Pinning it is what keeps an
  // integrated GPU from taking the model off the real card.
  private async deviceFor(hardware: HardwareInfo, bin: string, legacyTag: string): Promise<string> {
    const gpu = LocalAiManager.selectedGpu(hardware);
    const engine = readEngine(this.binDir, legacyTag, process.platform);
    this.engineWhere = gpu?.name ?? "";
    if (!gpu || !engine) return "";
    const devices = await listDevices(bin);
    const device = pickDevice(devices, gpu, engine.backend);
    const listed = devices.find((entry) => entry.name === device);
    this.engineWhere = listed ? `${listed.description} (${listed.name})` : `${gpu.name}, device chosen by llama.cpp`;
    return device;
  }

  // A server that was answering and went away is brought back, a few times
  // and with the reason on the status; past that the player is told where
  // to look and how to start it again.
  private scheduleRestart(why: string): void {
    const now = Date.now();
    this.crashes = this.crashes.filter((at) => now - at < CRASH_WINDOW_MS);
    this.crashes.push(now);
    const delay = this.restartDelays[this.crashes.length - 1];
    if (delay === undefined) {
      this.error =
        `The local AI server stopped ${this.crashes.length} times in ten minutes (last ${why}); see llama-server.log. ` +
        "Once the cause is fixed, start it again from Story AI, or install the story model again there.";
      this.emit();
      return;
    }
    this.error = `The local AI server stopped (${why}; see llama-server.log). Starting it again in ${Math.ceil(delay / 1000)}s...`;
    this.emit();
    this.clearRestart();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.start().catch(() => undefined);
    }, delay);
    this.restartTimer.unref?.();
  }

  private clearRestart(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  // Asked for from Story AI: the crash count is forgotten and the engine is
  // started afresh, whatever state it was left in.
  async restart(): Promise<void> {
    this.clearRestart();
    await this.stopServer();
    this.crashes = [];
    this.error = "";
    this.emit();
    await this.start();
  }

  // The status with an adopted server's liveness checked again: one that has
  // gone away is no longer "running", and the installed engine takes its
  // place. status() alone is a snapshot and never probes.
  async refresh(): Promise<LocalAiStatus> {
    if (this.externalServer && !this.startPromise && !(await this.compatibleServerAt())) {
      this.externalServer = false;
      this.error = `The AI server that was answering on port ${PORT} is gone; starting the installed one.`;
      this.emit();
      void this.start().catch(() => undefined);
    }
    return this.status();
  }

  // Stops only the llama-server, for a reinstall; stop() below is the quit
  // path and takes the image server down with it.
  private async stopServer(): Promise<void> {
    this.clearRestart();
    const child = this.child;
    this.child = null;
    this.externalServer = false;
    this.ready = false;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(killer);
          child.off("exit", done);
          child.off("error", done);
          resolve();
        };
        child.once("exit", done);
        child.once("error", done);
        const killer = setTimeout(() => { child.kill("SIGKILL"); done(); }, 8000);
        child.kill("SIGTERM");
      });
    }
  }

  async stop(): Promise<void> {
    await Promise.all([this.stopServer(), this.comfy.stop()]);
  }

  // The image stack shares the top-level busy and progress plumbing so the
  // renderer's one install screen serves both flows.
  async installComfy(): Promise<void> {
    if (this.busy) throw new Error("An install is already in progress.");
    this.busy = "downloading";
    this.error = "";
    this.emit();
    try {
      const hardware = await this.currentHardware();
      await this.comfy.install(hardware, (label, percent) => this.setProgress(label, percent));
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.busy = "";
      this.progress = null;
      this.emit();
    }
  }

  async startComfy(): Promise<void> {
    await this.comfy.start();
    this.emit();
  }

  async uninstallComfy(): Promise<void> {
    await this.comfy.uninstall();
    this.emit();
  }

  // Removes the text stack (engine, models, preset) but leaves the image
  // stack alone; the two live under one root yet uninstall independently.
  async uninstallText(): Promise<void> {
    await this.stopServer();
    const targets = [this.binDir, `${this.binDir}.new`, this.modelsDir, this.slotsDir, this.stateFile, this.presetFile, this.logFile];
    // A quit mid-download can leave the llama archive or its .part behind.
    try {
      for (const file of fs.readdirSync(this.rootDir)) {
        if (file.startsWith("llama-") || file.startsWith("cudart-")) targets.push(path.join(this.rootDir, file));
      }
    } catch {
      // Never installed.
    }
    for (const target of targets) {
      fs.rmSync(target, { recursive: true, force: true });
    }
    this.error = "";
    this.emit();
  }
}
