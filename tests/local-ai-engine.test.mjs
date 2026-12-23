// Which llama.cpp build the local AI installs and which device it runs on
// (src/main/local-ai/engine.ts, hardware.ts), after a Windows laptop with
// integrated graphics beside an NVIDIA card ran the story model on the
// integrated GPU, and every NVIDIA machine got the Vulkan build.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { enginePlan, vulkanPlan, parseDevices, pickDevice, engineCurrent, cudaAtLeast, findServer, readEngine, swapInEngine, releaseFrom, fetchLatestRelease, cudaBuilds, buildNumber } = require("../dist/main/local-ai/engine.js");
const { windowsGpus, mergeNvidia, parseNvidiaSmi, hardwareFor, cudaFromDriver, isUnified } = require("../dist/main/local-ai/hardware.js");
const { presetFor, utilityPresetSection, catalogEntry, sizeTiers } = require("../dist/main/local-ai/catalog.js");

// A build as llama.cpp publishes it (asset names as of b13638), each with
// the digest GitHub lists for it.
const TAG = "b13638";
const digest = (n) => `sha256:${String(n).padStart(64, "0")}`;
const NAMES = [
  `llama-${TAG}-bin-ubuntu-vulkan-x64.tar.gz`,
  `llama-${TAG}-bin-ubuntu-cuda-13.5-x64.tar.gz`, `cudart-llama-${TAG}-bin-ubuntu-cuda-13.5-x64.tar.gz`,
  `llama-${TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz`, `cudart-llama-${TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz`,
  `llama-${TAG}-bin-win-vulkan-x64.zip`,
  `llama-${TAG}-bin-win-cuda-13.5-x64.zip`, "cudart-llama-bin-win-cuda-13.5-x64.zip",
  `llama-${TAG}-bin-win-cuda-12.4-x64.zip`, "cudart-llama-bin-win-cuda-12.4-x64.zip",
  `llama-${TAG}-bin-macos-arm64.tar.gz`,
  // Other builds the app never picks.
  `llama-${TAG}-bin-win-rocm-10.0-x64.zip`, `llama-${TAG}-bin-ubuntu-cuda-13.5-arm64.tar.gz`,
];
const githubAssets = NAMES.map((name, i) => ({
  name,
  browser_download_url: `https://github.com/ggml-org/llama.cpp/releases/download/${TAG}/${name}`,
  size: (i + 1) * 1_048_576 * 10,
  digest: digest(i + 1),
}));
const release = releaseFrom(TAG, githubAssets);

const rtx = (extra = {}) => ({
  id: "GPU-1", name: "NVIDIA GeForce RTX 4070 Laptop GPU", vendor: "nvidia", vramGb: 8, integrated: false,
  computeCap: 8.9, cudaVersion: "13.4", index: 0, ...extra,
});

test("an NVIDIA card gets the CUDA build its driver can run, else Vulkan", () => {
  assert.equal(enginePlan("win32", "x64", rtx({ cudaVersion: "13.5" }), release).backend, "cuda13");
  assert.deepEqual(enginePlan("win32", "x64", rtx({ cudaVersion: "13.5" }), release).files, [`llama-${TAG}-bin-win-cuda-13.5-x64.zip`, "cudart-llama-bin-win-cuda-13.5-x64.zip"]);
  assert.equal(enginePlan("linux", "x64", rtx({ cudaVersion: "13.5" }), release).files[1], `cudart-llama-${TAG}-bin-ubuntu-cuda-13.5-x64.tar.gz`, "the runtime comes along");
  // A driver that runs CUDA 13.4 is older than this release's 13.5 toolkit:
  // its PTX would not compile, so the CUDA 12 build it can run.
  assert.equal(enginePlan("win32", "x64", rtx({ cudaVersion: "13.4" }), release).backend, "cuda12");
  assert.equal(enginePlan("linux", "x64", rtx({ cudaVersion: "12.6" }), release).backend, "vulkan", "Linux's CUDA 12 build is 12.8");
  assert.equal(enginePlan("win32", "x64", rtx({ cudaVersion: "12.6" }), release).backend, "cuda12", "Windows' is 12.4");
  // CUDA 13 dropped Pascal.
  assert.equal(enginePlan("win32", "x64", rtx({ computeCap: 6.1, name: "GeForce GTX 1080" }), release).backend, "cuda12");
  assert.equal(enginePlan("win32", "x64", rtx({ cudaVersion: "" }), release).backend, "vulkan", "no working driver");
});

test("the CUDA versions are read from the release's archive names, the newest of each", () => {
  assert.deepEqual(cudaBuilds("linux", release), {
    cuda13: { toolkit: "13.5", files: [`llama-${TAG}-bin-ubuntu-cuda-13.5-x64.tar.gz`, `cudart-llama-${TAG}-bin-ubuntu-cuda-13.5-x64.tar.gz`] },
    cuda12: { toolkit: "12.8", files: [`llama-${TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz`, `cudart-llama-${TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz`] },
  });
  assert.equal(cudaBuilds("win32", release).cuda12.toolkit, "12.4");
  const later = releaseFrom(TAG, [...githubAssets,
    { name: `llama-${TAG}-bin-win-cuda-13.7-x64.zip`, browser_download_url: "https://x/a.zip", size: 1, digest: digest(91) },
    { name: "cudart-llama-bin-win-cuda-13.7-x64.zip", browser_download_url: "https://x/b.zip", size: 1, digest: digest(92) },
  ]);
  assert.equal(cudaBuilds("win32", later).cuda13.toolkit, "13.7", "a newer 13.x build wins");
  const noRuntime = releaseFrom(TAG, githubAssets.filter((asset) => asset.name !== "cudart-llama-bin-win-cuda-13.5-x64.zip"));
  assert.equal(cudaBuilds("win32", noRuntime).cuda13, undefined, "a CUDA build with no runtime beside it is not offered");
});

test("CUDA versions compare part by part, so 13.10 is past 13.4", () => {
  assert.equal(cudaAtLeast("13.10", "13.4"), true);
  assert.equal(cudaAtLeast("13.4", "13.4"), true);
  assert.equal(cudaAtLeast("13.3", "13.4"), false);
  assert.equal(cudaAtLeast("12.10", "12.8"), true);
  assert.equal(cudaAtLeast("", "12.4"), false);
  assert.equal(cudaAtLeast(undefined, "12.4"), false);
  assert.equal(enginePlan("linux", "x64", rtx({ cudaVersion: "13.10" }), release).backend, "cuda13");
  assert.equal(enginePlan("linux", "x64", rtx({ cudaVersion: "12.10" }), release).backend, "cuda12");
});

test("AMD, Intel and no GPU run Vulkan; Apple Silicon Metal; others nothing", () => {
  assert.equal(enginePlan("win32", "x64", { id: "a", name: "AMD Radeon RX 7900 XT", vendor: "amd", vramGb: 20, integrated: false }, release).backend, "vulkan");
  assert.equal(enginePlan("linux", "x64", null, release).backend, "vulkan");
  assert.equal(enginePlan("darwin", "arm64", { id: "apple", name: "Apple Silicon", vendor: "apple", vramGb: 64, integrated: true }, release).backend, "metal");
  assert.equal(enginePlan("darwin", "x64", null, release), null);
  assert.equal(enginePlan("win32", "arm64", rtx(), release), null);
  assert.equal(vulkanPlan("darwin", "arm64", release), null);
});

test("only archives with a published digest are used, and each is checked against it", () => {
  const bare = releaseFrom(TAG, githubAssets.map((asset) => asset.name.includes("ubuntu-vulkan") ? { ...asset, digest: null } : asset));
  assert.equal(enginePlan("linux", "x64", null, bare), null, "no digest, no download");
  const plan = enginePlan("linux", "x64", null, release);
  assert.equal(plan.assets[plan.files[0]].sha256, "1".padStart(64, "0"));
  assert.equal(plan.assets[plan.files[0]].url, githubAssets[0].browser_download_url);
  assert.equal(plan.tag, TAG);
});

test("the latest stable release is resolved to the build it names", async () => {
  const asked = [];
  const answers = {
    "https://api.github.com/repos/ggml-org/llama.cpp/releases/latest": { tag_name: "v1.2.0", assets: [{ name: "nightly-tag.txt", browser_download_url: "https://example.test/nightly-tag.txt" }] },
    "https://example.test/nightly-tag.txt": `${TAG}\n`,
    [`https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/${TAG}`]: { tag_name: TAG, assets: githubAssets },
  };
  const fake = async (url) => {
    asked.push(url);
    const body = answers[url];
    if (body === undefined) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => body, text: async () => String(body) };
  };
  const got = await fetchLatestRelease(fake);
  assert.equal(got.tag, TAG);
  assert.equal(Object.keys(got.assets).length, NAMES.length);
  assert.equal(asked.length, 3);
  // A release that is itself a build needs no second lookup.
  const direct = await fetchLatestRelease(async () => ({ ok: true, status: 200, json: async () => ({ tag_name: TAG, assets: githubAssets }) }));
  assert.equal(direct.tag, TAG);
  await assert.rejects(fetchLatestRelease(async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(
    fetchLatestRelease(async (url) => url.endsWith("/latest")
      ? { ok: true, status: 200, json: async () => ({ tag_name: "v1.2.0", assets: [{ name: "nightly-tag.txt", browser_download_url: "https://x/t" }] }) }
      : { ok: true, status: 200, text: async () => "<html>" }),
    /not a build/,
  );
  assert.equal(buildNumber("b13368"), 13368);
  assert.equal(buildNumber("unknown"), 0);
});

test("an engine counts as current only at this release's build and the planned kind, or after its fallback", () => {
  const cuda = enginePlan("win32", "x64", rtx({ cudaVersion: "13.5" }), release);
  assert.equal(engineCurrent({ tag: TAG, backend: "cuda13" }, cuda), true);
  assert.equal(engineCurrent({ tag: TAG, backend: "vulkan" }, cuda), false, "an NVIDIA card left on Vulkan is replaced");
  assert.equal(engineCurrent({ tag: TAG, backend: "vulkan", wanted: "cuda13" }, cuda), true, "a fallback is not retried every start");
  assert.equal(engineCurrent({ tag: "b12110", backend: "cuda13" }, cuda), false, "an older build is replaced");
  assert.equal(engineCurrent(null, cuda), false);
});

const laptopVulkan = `
ggml_vulkan: Found 2 Vulkan devices:
Available devices:
  Vulkan0: Intel(R) UHD Graphics 770 (16226 MiB, 15000 MiB free)
  Vulkan1: NVIDIA GeForce RTX 4070 Laptop GPU (8188 MiB, 7800 MiB free)
`;

test("the device list is read from llama-server --list-devices", () => {
  assert.deepEqual(parseDevices(laptopVulkan), [
    { name: "Vulkan0", description: "Intel(R) UHD Graphics 770", totalMiB: 16226 },
    { name: "Vulkan1", description: "NVIDIA GeForce RTX 4070 Laptop GPU", totalMiB: 8188 },
  ]);
  assert.deepEqual(parseDevices("Available devices:\n  (none)\n"), []);
  assert.deepEqual(
    parseDevices("  Vulkan0: AMD Radeon 8060S Graphics (RADV GFX1151) (123392 MiB, 122496 MiB free)"),
    [{ name: "Vulkan0", description: "AMD Radeon 8060S Graphics (RADV GFX1151)", totalMiB: 123392 }],
  );
});

test("the chosen card is pinned by name, never an integrated GPU of another vendor", () => {
  const devices = parseDevices(laptopVulkan);
  assert.equal(pickDevice(devices, rtx(), "vulkan"), "Vulkan1", "not the UHD that reports more memory");
  // The player picked the iGPU on purpose.
  assert.equal(pickDevice(devices, { id: "i", name: "Intel(R) UHD Graphics 770", vendor: "intel", vramGb: 0, integrated: true }, "vulkan"), "Vulkan0");
  // Vulkan cannot see the NVIDIA card: leave it to llama.cpp rather than
  // pin the Intel GPU.
  assert.equal(pickDevice(devices.slice(0, 1), rtx(), "vulkan"), "");
  assert.equal(pickDevice(devices, null, "vulkan"), "");
  assert.equal(pickDevice([], rtx(), "cuda13"), "");
});

test("twin cards: CUDA by nvidia-smi's index, Vulkan by memory", () => {
  const twins = parseDevices("  CUDA0: NVIDIA GeForce RTX 3090 (24576 MiB, 24000 MiB free)\n  CUDA1: NVIDIA GeForce RTX 3090 (24576 MiB, 24000 MiB free)");
  assert.equal(pickDevice(twins, rtx({ name: "NVIDIA GeForce RTX 3090", index: 1 }), "cuda13"), "CUDA1");
  const amd = parseDevices("  Vulkan0: AMD Radeon Graphics (RADV GFX1103_R1) (32000 MiB, 30000 MiB free)\n  Vulkan1: AMD Radeon RX 7600 (RADV NAVI33) (8176 MiB, 8000 MiB free)");
  assert.equal(pickDevice(amd, { id: "p", name: "AMD Radeon graphics", vendor: "amd", vramGb: 8, integrated: false }, "vulkan"), "Vulkan1");
  assert.equal(pickDevice(amd, { id: "q", name: "AMD Radeon graphics", vendor: "amd", vramGb: 0.5, integrated: true }, "vulkan"), "Vulkan0");
});

test("nvidia-smi rows, names with commas included", () => {
  const rows = parseNvidiaSmi("0, GPU-aaa, NVIDIA GeForce RTX 4070 Laptop GPU, 8188, 8.9, 581.42\n1, GPU-bbb, NVIDIA RTX A6000, Ada, 49140, 8.6, 581.42\n", "13.0");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { id: "GPU-aaa", name: "NVIDIA GeForce RTX 4070 Laptop GPU", vendor: "nvidia", vramGb: 8, integrated: false, computeCap: 8.9, driverVersion: "581.42", cudaVersion: "13.0", index: 0 });
  assert.equal(rows[1].name, "NVIDIA RTX A6000, Ada");
  assert.equal(rows[1].vramGb, 48);
  assert.equal(parseNvidiaSmi("0, GPU-c, Tesla P40, 24576, , 535.54", "")[0].cudaVersion, "12.2", "the driver branch stands in");
  assert.equal(cudaFromDriver("580.65.06"), "13.0");
  assert.equal(cudaFromDriver("garbage"), "");
});

const windowsLaptop = {
  cim: [
    { Name: "Intel(R) UHD Graphics", AdapterRAM: 134217728 },
    { Name: "NVIDIA GeForce RTX 4070 Laptop GPU", AdapterRAM: 4293918720 },
    { Name: "Microsoft Basic Display Adapter", AdapterRAM: 0 },
  ],
  reg: [
    { Name: "Intel(R) UHD Graphics", Bytes: 134217728 },
    { Name: "NVIDIA GeForce RTX 4070 Laptop GPU", Bytes: 8585740288 },
  ],
};

test("a Windows laptop lists both adapters and runs on the NVIDIA card", () => {
  const smi = parseNvidiaSmi("0, GPU-aaa, NVIDIA GeForce RTX 4070 Laptop GPU, 8188, 8.9, 581.42", 13.0);
  const gpus = mergeNvidia(windowsGpus(windowsLaptop), smi);
  assert.deepEqual(gpus.map((gpu) => [gpu.name, gpu.integrated]), [
    ["Intel(R) UHD Graphics", true],
    ["NVIDIA GeForce RTX 4070 Laptop GPU", false],
  ]);
  const hardware = hardwareFor({ platform: "win32", arch: "x64", ramGb: 32 }, gpus, "");
  assert.equal(hardware.gpuId, "GPU-aaa");
  assert.equal(hardware.gpuVendor, "nvidia");
  assert.equal(hardware.vramGb, 8);
  assert.equal(hardware.unifiedMemory, false);
  // The player's pick wins, and an unknown id falls back to the best.
  assert.equal(hardwareFor({ platform: "win32", arch: "x64", ramGb: 32 }, gpus, "win:Intel(R) UHD Graphics").gpuName, "Intel(R) UHD Graphics");
  assert.equal(hardwareFor({ platform: "win32", arch: "x64", ramGb: 32 }, gpus, "gone").gpuId, "GPU-aaa");
});

test("an AMD APU beside an NVIDIA card no longer makes the machine 'unified'", () => {
  const apu = { id: "pci:0000:c4:00.0", name: "AMD Phoenix1", vendor: "amd", vramGb: 0.5, integrated: true };
  const card = rtx({ id: "GPU-z", vramGb: 12 });
  const shared = new Map([[apu.id, 31]]);
  const hardware = hardwareFor({ platform: "linux", arch: "x64", ramGb: 64 }, [apu, card], "", shared);
  assert.equal(hardware.gpuId, "GPU-z");
  assert.equal(hardware.unifiedMemory, false);
  assert.equal(hardware.vramGb, 12);
  // Picking the APU makes it unified, as an APU alone always was.
  const onApu = hardwareFor({ platform: "linux", arch: "x64", ramGb: 64 }, [apu, card], apu.id, shared);
  assert.equal(onApu.unifiedMemory, true);
  assert.equal(onApu.vramGb, 64);
  // A 24 GB card in a 32 GB machine is a card, not unified memory.
  assert.equal(isUnified(rtx({ vramGb: 24 }), 32, 0), false);
});

test("16 GB is recommended Qwen4, with gpt-oss-20b still on offer; 24 GB keeps Qwen3.6", () => {
  const card = (vramGb) => ({ platform: "win32", arch: "x64", ramGb: 32, vramGb, gpuName: "", gpuVendor: "nvidia", unifiedMemory: false });
  const at16 = sizeTiers(card(16), "");
  assert.equal(at16.find((tier) => tier.recommended)?.id, "qwen4-16gb");
  assert.equal(at16.find((tier) => tier.id === "gpt-oss-20b")?.fits, true, "gpt-oss-20b can still be picked");
  assert.equal(sizeTiers(card(24), "").find((tier) => tier.recommended)?.id, "qwen-q3");
  assert.equal(sizeTiers(card(12), "").some((tier) => tier.fits), false, "under 16 GB nothing is offered");
  // A Mac's graphics get a share of its memory: 24 GB is enough for Qwen4.
  const mac = { platform: "darwin", arch: "arm64", ramGb: 24, vramGb: 0, gpuName: "", gpuVendor: "apple", unifiedMemory: true };
  assert.equal(sizeTiers(mac, "").find((tier) => tier.recommended)?.id, "qwen4-16gb");
});

test("Qwen4's preset shares one cache across three slots, saves the prompts it read, keeps the n-gram table on disk, and stays on a 16 GB card", () => {
  const card = { platform: "linux", arch: "x64", ramGb: 32, vramGb: 16, gpuName: "", gpuVendor: "amd", unifiedMemory: false };
  const entry = catalogEntry("qwen4-16gb");
  assert.equal(entry.parts.length, 1, "the n-gram table is a second file");
  assert.equal(entry.parts[0].file, "Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf");
  const preset = presetFor(entry, "/m/Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf", card, "", "/ai/slots");
  for (const line of ["c = 98304", "parallel = 3", "kv-unified = true", "ctx-checkpoints = 7", "checkpoint-min-step = 5632", "slot-save-path = /ai/slots", "load-mode = mmap", "lazy-mode = on", "override-tensor = per_layer_token_embd=CPU", "reasoning = off"]) {
    assert.match(preset, new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"), line);
  }
  assert.doesNotMatch(preset, /^kv-unified-per-slot/m, "a table's turns may use the whole cache");
  assert.doesNotMatch(presetFor(catalogEntry("gpt-oss-20b"), "/m.gguf", card, "", "/ai/slots"), /^slot-save-path/m, "only the model that needs its prompts saved");
  assert.doesNotMatch(preset, /^cpu-moe/m, "the 11.9 GB that loads fits a 16 GB card whole");
  assert.doesNotMatch(preset, /^cache-ram/m, "a discrete card keeps the host prompt cache");
});

test("a machine whose graphics share one memory turns the host prompt cache off for both models", () => {
  const unified = { platform: "linux", arch: "x64", ramGb: 128, vramGb: 0, gpuName: "", gpuVendor: "amd", unifiedMemory: true };
  for (const id of ["qwen4-16gb", "gpt-oss-20b", "qwen-q8"]) {
    assert.match(presetFor(catalogEntry(id), "/m.gguf", unified), /^cache-ram = 0$/m, id);
  }
  assert.match(utilityPresetSection("/u.gguf", "", true), /^cache-ram = 0$/m);
  assert.doesNotMatch(utilityPresetSection("/u.gguf", ""), /^cache-ram/m);
});

test("the preset pins the device for both models", () => {
  const hardware = { platform: "win32", arch: "x64", ramGb: 32, vramGb: 8, gpuName: "", gpuVendor: "nvidia", unifiedMemory: false };
  const story = presetFor(catalogEntry("gpt-oss-20b"), "C:/m.gguf", hardware, "CUDA0");
  assert.match(story, /^device = CUDA0$/m);
  assert.match(utilityPresetSection("C:/u.gguf", "CUDA0"), /^device = CUDA0$/m);
  assert.doesNotMatch(presetFor(catalogEntry("gpt-oss-20b"), "C:/m.gguf", hardware), /^device/m, "no device: llama.cpp chooses");
});

test("the installed engine is read for the platform it is given, not the one running the test", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-engine-"));
  try {
    fs.mkdirSync(path.join(dir, "llama-b10621"));
    fs.writeFileSync(path.join(dir, "llama-b10621", "llama-server.exe"), "");
    assert.equal(findServer(dir, "win32"), path.join(dir, "llama-b10621", "llama-server.exe"));
    assert.equal(findServer(dir, "linux"), null, "a Linux install looks for llama-server");
    assert.deepEqual(readEngine(dir, "b10621", "win32"), { tag: "b10621", backend: "vulkan" }, "a legacy Windows install was the Vulkan build");
    assert.equal(readEngine(dir, "b10621", "darwin"), null);
    fs.writeFileSync(path.join(dir, "llama-b10621", "llama-server"), "");
    assert.deepEqual(readEngine(dir, "b10621", "darwin"), { tag: "b10621", backend: "metal" }, "a legacy Mac install was the Metal build");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a new engine that cannot take the old one's place leaves the old engine whole", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-engine-"));
  const bin = path.join(dir, "bin");
  const staging = `${bin}.new`;
  try {
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "llama-server"), "old");
    fs.mkdirSync(staging);
    fs.writeFileSync(path.join(staging, "llama-server"), "new");
    // Windows refuses the move while a file in the new folder is held open.
    const locked = {
      ...fs,
      existsSync: fs.existsSync,
      rmSync: fs.rmSync,
      renameSync: (from, to) => {
        if (from === staging) throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
        fs.renameSync(from, to);
      },
    };
    assert.throws(() => swapInEngine(staging, bin, locked), /EPERM/);
    assert.equal(fs.readFileSync(path.join(bin, "llama-server"), "utf8"), "old", "the engine that worked is still there");

    swapInEngine(staging, bin);
    assert.equal(fs.readFileSync(path.join(bin, "llama-server"), "utf8"), "new");
    assert.equal(fs.existsSync(`${bin}.old`), false, "the old engine is cleared once the new one is in place");
    assert.equal(fs.existsSync(staging), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
