import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { GpuInfo } from "../../shared/types";
import { downloadVerified } from "./download";

const runFile = promisify(execFile);

// Which llama.cpp build runs the story model, and on which device.
//
// Always llama.cpp's latest stable release, looked up on GitHub when the AI
// engine is installed and again when the local AI starts (at most once a
// day; manager.ts keeps the answer), never a build pinned in this app: new
// models such as Qwen4 need a recent llama.cpp, and a pin went stale within
// weeks. A stable release (v1.2.0 and on) carries one file, nightly-tag.txt,
// naming the numbered build it stands for (b13368); that build's release
// holds the archives, and GitHub publishes each archive's SHA-256, which the
// download is checked against. An archive with no published digest is never
// used. The preset (catalog.ts) only uses flags every build since b10662
// has.
//
// The build follows the card the local AI runs on: CUDA for an NVIDIA card
// whose driver runs the CUDA version the build was made with, Vulkan for
// AMD, Intel and older NVIDIA drivers, Metal on Apple Silicon. The device is
// then pinned by name from `llama-server --list-devices`, so a machine with
// an integrated GPU beside the real card never ends up running the model on
// the wrong one.

const RELEASES = "https://api.github.com/repos/ggml-org/llama.cpp/releases";

export type EngineBackend = "cuda13" | "cuda12" | "vulkan" | "metal";

export interface ReleaseAsset {
  url: string;
  sha256: string;
  // Download size, for the disk check and the progress label.
  mb: number;
}

// One numbered llama.cpp build and the archives it ships.
export interface EngineRelease {
  tag: string;
  assets: Record<string, ReleaseAsset>;
}

export interface EnginePlan {
  backend: EngineBackend;
  // For people: "CUDA 13", "Vulkan".
  label: string;
  tag: string;
  // The first archive holds llama-server; the rest are runtime libraries
  // that must sit beside it (the CUDA builds look in their own folder).
  files: string[];
  assets: Record<string, ReleaseAsset>;
}

const LABELS: Record<EngineBackend, string> = {
  cuda13: "CUDA 13",
  cuda12: "CUDA 12",
  vulkan: "Vulkan",
  metal: "Metal",
};

export function backendLabel(backend: string): string {
  return LABELS[backend as EngineBackend] ?? backend;
}

export function engineSupported(platform: string, arch: string): boolean {
  return (platform === "linux" || platform === "win32") ? arch === "x64" : platform === "darwin" && arch === "arm64";
}

// The number of a build tag ("b13368" is 13368); 0 for anything else, such
// as the "unknown" a legacy install records.
export function buildNumber(tag: string): number {
  const match = /^b(\d+)$/.exec(tag);
  return match ? Number(match[1]) : 0;
}

interface GithubAsset {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
  digest?: unknown;
}

// A build's archives as GitHub lists them, keeping only those with a
// published SHA-256.
export function releaseFrom(tag: string, assets: unknown): EngineRelease {
  const out: Record<string, ReleaseAsset> = {};
  for (const asset of Array.isArray(assets) ? (assets as GithubAsset[]) : []) {
    const digest = typeof asset?.digest === "string" ? /^sha256:([0-9a-f]{64})$/i.exec(asset.digest) : null;
    if (typeof asset?.name !== "string" || typeof asset.browser_download_url !== "string" || !digest?.[1]) continue;
    out[asset.name] = {
      url: asset.browser_download_url,
      sha256: digest[1].toLowerCase(),
      mb: Math.max(1, Math.round((typeof asset.size === "number" ? asset.size : 0) / 1_048_576)),
    };
  }
  return { tag, assets: out };
}

// llama.cpp's latest stable release, resolved to the numbered build behind
// it. Throws when GitHub cannot be reached or answers with something else.
export async function fetchLatestRelease(fetchImpl: typeof fetch = fetch, timeoutMs = 20_000): Promise<EngineRelease> {
  const get = async (url: string): Promise<Response> => {
    const response = await fetchImpl(url, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "open-game-master-app" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
    return response;
  };
  const latest = (await (await get(`${RELEASES}/latest`)).json()) as { tag_name?: unknown; assets?: GithubAsset[] };
  // A release tagged as a build already holds its archives.
  if (typeof latest?.tag_name === "string" && buildNumber(latest.tag_name) > 0) {
    return releaseFrom(latest.tag_name, latest.assets);
  }
  const pointer = (latest?.assets ?? []).find((asset) => asset?.name === "nightly-tag.txt");
  if (typeof pointer?.browser_download_url !== "string") throw new Error("llama.cpp's latest release names no build.");
  const tag = (await (await get(pointer.browser_download_url)).text()).trim();
  if (!buildNumber(tag)) throw new Error(`llama.cpp's latest release names "${tag.slice(0, 40)}", which is not a build.`);
  const build = (await (await get(`${RELEASES}/tags/${tag}`)).json()) as { assets?: unknown };
  return releaseFrom(tag, build?.assets);
}

function planOf(backend: EngineBackend, release: EngineRelease, files: string[], label = LABELS[backend]): EnginePlan | null {
  if (!files.length || files.some((file) => !release.assets[file])) return null;
  return {
    backend,
    label,
    tag: release.tag,
    files,
    assets: Object.fromEntries(files.map((file) => [file, release.assets[file] as ReleaseAsset])),
  };
}

function vulkanFiles(platform: string, tag: string): string[] {
  return [platform === "linux" ? `llama-${tag}-bin-ubuntu-vulkan-x64.tar.gz` : `llama-${tag}-bin-win-vulkan-x64.zip`];
}

// The newest CUDA build of each major version in the release, with the
// runtime archive beside it: "13.5" and "12.8" on Linux, "13.5" and "12.4"
// on Windows as of late 2026, read from the archive names rather than
// assumed.
export function cudaBuilds(platform: string, release: EngineRelease): Partial<Record<"cuda13" | "cuda12", { toolkit: string; files: string[] }>> {
  const linux = platform === "linux";
  const main = linux
    ? new RegExp(`^llama-${release.tag}-bin-ubuntu-cuda-(\\d+)\\.(\\d+)-x64\\.tar\\.gz$`)
    : new RegExp(`^llama-${release.tag}-bin-win-cuda-(\\d+)\\.(\\d+)-x64\\.zip$`);
  const out: Partial<Record<"cuda13" | "cuda12", { toolkit: string; files: string[]; minor: number }>> = {};
  for (const name of Object.keys(release.assets)) {
    const match = main.exec(name);
    if (!match) continue;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const key = major === 13 ? "cuda13" : major === 12 ? "cuda12" : null;
    if (!key) continue;
    const toolkit = `${major}.${minor}`;
    const runtime = linux ? `cudart-llama-${release.tag}-bin-ubuntu-cuda-${toolkit}-x64.tar.gz` : `cudart-llama-bin-win-cuda-${toolkit}-x64.zip`;
    if (!release.assets[runtime]) continue;
    if ((out[key]?.minor ?? -1) < minor) out[key] = { toolkit, files: [name, runtime], minor };
  }
  return Object.fromEntries(Object.entries(out).map(([key, value]) => [key, { toolkit: value.toolkit, files: value.files }]));
}

// Whether a CUDA version ("13.10", as nvidia-smi prints it) is at least
// another, part by part: read as decimals 13.10 would be 13.1 and fall below
// 13.4.
export function cudaAtLeast(version: string | number | undefined, min: string): boolean {
  const parts = (value: string) => value.split(".").map((part) => parseInt(part, 10) || 0);
  const have = parts(String(version ?? ""));
  const want = parts(min);
  for (let i = 0; i < Math.max(have.length, want.length); i++) {
    const diff = (have[i] ?? 0) - (want[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

// What to install from this release for the card the local AI runs on. null
// where the app has no build for the platform, or the release lacks it.
//
// The driver must run at least the CUDA version a build was compiled with:
// these builds carry PTX for most cards, and a driver older than the toolkit
// cannot compile it ("the provided PTX was compiled with an unsupported
// toolchain" on the first request), so CUDA's minor-version compatibility
// does not hold here.
export function enginePlan(platform: string, arch: string, gpu: GpuInfo | null | undefined, release: EngineRelease): EnginePlan | null {
  if (!engineSupported(platform, arch)) return null;
  if (platform === "darwin") return planOf("metal", release, [`llama-${release.tag}-bin-macos-arm64.tar.gz`]);
  if (gpu?.vendor === "nvidia") {
    const cuda = gpu.cudaVersion;
    const cc = gpu.computeCap ?? 0;
    const builds = cudaBuilds(platform, release);
    // CUDA 13 dropped Maxwell, Pascal and Volta (compute capability < 7.5).
    const c13 = builds.cuda13;
    if (c13 && cudaAtLeast(cuda, c13.toolkit) && (cc === 0 || cc >= 7.5)) {
      const plan = planOf("cuda13", release, c13.files);
      if (plan) return plan;
    }
    const c12 = builds.cuda12;
    if (c12 && cudaAtLeast(cuda, c12.toolkit) && (cc === 0 || cc >= 5)) {
      const plan = planOf("cuda12", release, c12.files);
      if (plan) return plan;
    }
  }
  // AMD and Intel run best and most reliably on Vulkan (the ROCm and SYCL
  // builds need runtimes most machines do not have); so does an NVIDIA card
  // whose driver is too old for either CUDA build.
  return planOf("vulkan", release, vulkanFiles(platform, release.tag));
}

// The plan to fall back on when a CUDA build cannot see the card.
export function vulkanPlan(platform: string, arch: string, release: EngineRelease): EnginePlan | null {
  if (!engineSupported(platform, arch) || platform === "darwin") return null;
  return planOf("vulkan", release, vulkanFiles(platform, release.tag));
}

export function planDownloadMb(plan: EnginePlan): number {
  return plan.files.reduce((sum, file) => sum + (plan.assets[file]?.mb ?? 0), 0);
}

// ---------- devices ----------

export interface LlamaDevice {
  // What --device takes: "CUDA0", "Vulkan1", "MTL0".
  name: string;
  description: string;
  totalMiB: number;
}

// `llama-server --list-devices` prints
//   Available devices:
//     Vulkan0: AMD Radeon 8060S Graphics (RADV GFX1151) (123392 MiB, 122496 MiB free)
export function parseDevices(output: string): LlamaDevice[] {
  const devices: LlamaDevice[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z][A-Za-z0-9_-]*\d+):\s+(.+?)\s+\((\d+)\s*MiB,\s*\d+\s*MiB free\)\s*$/.exec(line);
    if (match?.[1] && match[2] && match[3]) {
      devices.push({ name: match[1], description: match[2], totalMiB: Number(match[3]) });
    }
  }
  return devices;
}

const VENDOR_WORDS: Record<string, RegExp> = {
  nvidia: /nvidia|geforce|quadro|tesla|\brtx\b|\bgtx\b/i,
  amd: /\bamd\b|radeon|\bati\b/i,
  intel: /intel|\barc\b|iris|\buhd\b/i,
};

const GENERIC = new Set(["graphics", "gpu", "laptop", "corporation", "inc", "advanced", "micro", "devices", "ati", "radv"]);

function tokens(name: string): Set<string> {
  const words = name
    .toLowerCase()
    .replace(/\((tm|r)\)|™|®/g, " ")
    .split(/[^a-z0-9]+/)
    .filter((word) => (word.length > 1 || /\d/.test(word)) && !GENERIC.has(word));
  const out = new Set(words);
  // "Navi 31" and "NAVI31" are the same chip.
  for (let i = 0; i + 1 < words.length; i++) out.add(`${words[i]}${words[i + 1]}`);
  return out;
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const word of a) if (b.has(word)) n += /\d/.test(word) ? 2 : 1;
  return n;
}

// The --device value that is the chosen card, "" when no listed device can
// be told to be it (llama.cpp's own choice then stands: discrete cards
// before integrated ones). Never a device of another vendor, so an Intel or
// AMD iGPU is not picked for an NVIDIA card that Vulkan cannot see.
export function pickDevice(devices: LlamaDevice[], gpu: GpuInfo | null | undefined, backend: EngineBackend): string {
  if (!gpu || backend === "metal") return "";
  const prefix = backend === "vulkan" ? "Vulkan" : "CUDA";
  const vendorWord = VENDOR_WORDS[gpu.vendor];
  const candidates = devices.filter(
    (device) => device.name.startsWith(prefix) && (backend !== "vulkan" || !vendorWord || vendorWord.test(device.description)),
  );
  if (!candidates.length) return "";
  const want = tokens(gpu.name);
  const scored = candidates.map((device) => ({ device, score: overlap(want, tokens(device.description)) }));
  const best = Math.max(...scored.map((entry) => entry.score));
  let tied = scored.filter((entry) => entry.score === best).map((entry) => entry.device);
  // A Vulkan device that shares nothing with the name is only taken when
  // the vendor check already narrowed it to one.
  if (best === 0 && backend === "vulkan" && candidates.length > 1) return "";
  if (tied.length > 1 && backend !== "vulkan" && gpu.index !== undefined) {
    // CUDA counts in PCI order here (CUDA_DEVICE_ORDER), as nvidia-smi does.
    const byIndex = tied.find((device) => device.name === `${prefix}${gpu.index}`);
    if (byIndex) tied = [byIndex];
  }
  if (tied.length > 1) {
    // Same name twice (two AMD cards known only as "Radeon"): the one whose
    // memory matches. An integrated GPU reports shared RAM, so it is the
    // larger one.
    const expectMiB = gpu.vramGb * 1024;
    tied.sort((a, b) =>
      gpu.integrated ? b.totalMiB - a.totalMiB : Math.abs(a.totalMiB - expectMiB) - Math.abs(b.totalMiB - expectMiB),
    );
  }
  return tied[0]?.name ?? "";
}

// ---------- the installed engine ----------

export interface InstalledEngine {
  tag: string;
  backend: EngineBackend;
  // What the plan asked for, when a fallback was installed instead (a CUDA
  // build that could not see the card): the same plan is then not retried
  // at every start.
  wanted?: EngineBackend;
}

const MARKER = "engine.json";

export function findServer(dir: string, platform: string): string | null {
  const name = platform === "win32" ? "llama-server.exe" : "llama-server";
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === name) return full;
    }
  }
  return null;
}

// The engine in binDir. One from before the marker existed was always the
// Vulkan build (Metal on a Mac), at the tag state.json recorded.
export function readEngine(binDir: string, legacyTag: string, platform: string): InstalledEngine | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(binDir, MARKER), "utf8")) as InstalledEngine;
    if (parsed?.tag && parsed.backend in LABELS) return parsed;
  } catch {
    // No marker: a legacy install, or none.
  }
  if (!findServer(binDir, platform)) return null;
  return { tag: legacyTag || "unknown", backend: platform === "darwin" ? "metal" : "vulkan" };
}

// Whether the installed engine is the right kind for the plan.
export function sameBackend(installed: InstalledEngine, plan: EnginePlan): boolean {
  return installed.backend === plan.backend || installed.wanted === plan.backend;
}

// Whether the installed engine is this release's build of the planned kind.
export function engineCurrent(installed: InstalledEngine | null, plan: EnginePlan): boolean {
  return installed !== null && installed.tag === plan.tag && sameBackend(installed, plan);
}

// llama-server's environment: its shared libraries sit beside it (Linux
// looks there through LD_LIBRARY_PATH too), and CUDA counts cards in PCI
// order, the order nvidia-smi's index uses.
export function engineEnv(bin: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    LD_LIBRARY_PATH: `${path.dirname(bin)}:${process.env.LD_LIBRARY_PATH ?? ""}`,
    CUDA_DEVICE_ORDER: "PCI_BUS_ID",
  };
}

export async function listDevices(bin: string): Promise<LlamaDevice[]> {
  try {
    const { stdout, stderr } = await runFile(bin, ["--list-devices"], {
      env: engineEnv(bin),
      timeout: 60_000,
      windowsHide: true,
    });
    return parseDevices(`${stdout}\n${stderr}`);
  } catch (err) {
    const out = err as { stdout?: unknown; stderr?: unknown };
    return parseDevices(`${String(out.stdout ?? "")}\n${String(out.stderr ?? "")}`);
  }
}

function moveFilesInto(from: string, to: string): void {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const full = path.join(from, entry.name);
    if (entry.isDirectory()) moveFilesInto(full, to);
    else fs.renameSync(full, path.join(to, entry.name));
  }
}

type Progress = (label: string, percent: number) => void;

// Downloads and unpacks one plan into an empty folder: the first archive as
// it comes, the runtime archives flattened in beside llama-server.
async function unpackPlan(plan: EnginePlan, platform: string, rootDir: string, target: string, onProgress: Progress): Promise<string> {
  const total = Math.max(1, planDownloadMb(plan));
  let done = 0;
  const label = `Downloading the AI engine (llama.cpp ${plan.tag}, ${plan.label}, about ${total} MB)`;
  let bin: string | null = null;
  for (const [i, file] of plan.files.entries()) {
    const archive = path.join(rootDir, file);
    const asset = plan.assets[file];
    if (!asset) throw new Error(`The llama.cpp ${plan.tag} release has no ${file}.`);
    const share = asset.mb / total;
    await downloadVerified(asset.url, archive, {
      kind: "archive",
      sha256: asset.sha256,
      onProgress: (percent) => onProgress(label, done + share * percent),
    });
    done += share * 100;
    // bsdtar (shipped on Windows 10+ and macOS) and GNU tar both unpack
    // .tar.gz; bsdtar also reads the Windows .zip assets.
    if (i === 0) {
      await runFile("tar", ["-xf", archive, "-C", target]);
      bin = findServer(target, platform);
      if (!bin) throw new Error("The llama.cpp archive did not contain llama-server.");
    } else {
      const extra = path.join(target, `.extra-${i}`);
      fs.mkdirSync(extra, { recursive: true });
      await runFile("tar", ["-xf", archive, "-C", extra]);
      moveFilesInto(extra, path.dirname(bin as string));
      fs.rmSync(extra, { recursive: true, force: true });
    }
    fs.rmSync(archive, { force: true });
  }
  return bin as string;
}

type SwapFs = Pick<typeof fs, "existsSync" | "renameSync" | "rmSync">;

// Puts the staged engine where the current one is. The current one is moved
// aside first and put back if the staged one cannot take its place: deleting
// it in place can stop partway on Windows (a file the running server or an
// antivirus scan holds open), which left neither engine whole. A leftover
// aside folder is cleared by the next install.
export function swapInEngine(staging: string, binDir: string, ops: SwapFs = fs): void {
  const aside = `${binDir}.old`;
  ops.rmSync(aside, { recursive: true, force: true });
  const had = ops.existsSync(binDir);
  if (had) ops.renameSync(binDir, aside);
  try {
    ops.renameSync(staging, binDir);
  } catch (err) {
    if (had) ops.renameSync(aside, binDir);
    throw err;
  }
  try {
    ops.rmSync(aside, { recursive: true, force: true });
  } catch {
    // Still held open: the new engine is in place, and the next install clears it.
  }
}

// Installs the plan's engine beside the current one and swaps it in only
// once it is whole, so a failed or cancelled download never leaves the
// player without the engine that worked. A CUDA build that cannot see any
// CUDA device (a driver that is missing or too old after all) is replaced
// by the Vulkan build, which runs on every vendor's driver.
export async function installEngine(opts: {
  // The platform the plan was made for, which names the binary.
  platform: string;
  rootDir: string;
  binDir: string;
  plan: EnginePlan;
  fallback: EnginePlan | null;
  onProgress: Progress;
}): Promise<InstalledEngine> {
  const staging = `${opts.binDir}.new`;
  const fresh = () => {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });
  };
  try {
    fresh();
    let bin = await unpackPlan(opts.plan, opts.platform, opts.rootDir, staging, opts.onProgress);
    let backend = opts.plan.backend;
    if (backend.startsWith("cuda")) {
      opts.onProgress("Checking the AI engine can see your graphics card", 100);
      const devices = await listDevices(bin);
      if (!devices.some((device) => device.name.startsWith("CUDA"))) {
        if (!opts.fallback) throw new Error("The CUDA build of llama.cpp could not find your NVIDIA card. Update the NVIDIA driver and install again.");
        fresh();
        bin = await unpackPlan(opts.fallback, opts.platform, opts.rootDir, staging, opts.onProgress);
        backend = opts.fallback.backend;
      }
    }
    const engine: InstalledEngine = { tag: opts.plan.tag, backend, ...(backend !== opts.plan.backend ? { wanted: opts.plan.backend } : {}) };
    fs.writeFileSync(path.join(staging, MARKER), JSON.stringify(engine, null, 2));
    swapInEngine(staging, opts.binDir);
    return engine;
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

export function describeEngine(engine: InstalledEngine | null, where: string): string {
  if (!engine) return "";
  return `llama.cpp ${engine.tag}, ${backendLabel(engine.backend)}${where ? ` on ${where}` : ""}`;
}
