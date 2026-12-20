import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ComfyManager,
  OUTSIDE_ORIGINS,
  installCommands,
  looksLikeComfy,
  parsePythonVersion,
  pythonCandidates,
  pythonSupported,
  torchIndexUrl,
  venvPython,
  CHECKPOINT,
  COMFY_TAG,
} from "../dist/main/local-ai/comfy.js";

const nvidiaPc = {
  platform: "linux",
  arch: "x64",
  ramGb: 32,
  vramGb: 16,
  gpuName: "RTX 4080",
  gpuVendor: "nvidia",
  unifiedMemory: false,
};

const blackwellPc = { ...nvidiaPc, gpuName: "RTX 5090", gpuCompute: 12 };
const amdLinux = { ...nvidiaPc, gpuName: "Radeon RX 7800 XT", gpuVendor: "amd" };
const amdWindows = { ...amdLinux, platform: "win32" };
const cpuOnly = { ...nvidiaPc, vramGb: 0, gpuName: "", gpuVendor: "" };
const mac = {
  platform: "darwin",
  arch: "arm64",
  ramGb: 64,
  vramGb: 64,
  gpuName: "Apple Silicon",
  gpuVendor: "apple",
  unifiedMemory: true,
};

test("the torch index follows the GPU vendor", () => {
  // cu124 has no torch for Python 3.14, so an install there found nothing.
  assert.equal(torchIndexUrl({ ...nvidiaPc, gpuCompute: 8.9 }), "https://download.pytorch.org/whl/cu126");
  // A card whose compute capability is unknown gets the broadest CUDA build.
  assert.equal(torchIndexUrl(nvidiaPc), "https://download.pytorch.org/whl/cu126");
  // Blackwell needs CUDA 12.8.
  assert.equal(torchIndexUrl(blackwellPc), "https://download.pytorch.org/whl/cu128");
  assert.equal(torchIndexUrl({ ...nvidiaPc, gpuCompute: 10 }), "https://download.pytorch.org/whl/cu128");
  assert.equal(torchIndexUrl(amdLinux), "https://download.pytorch.org/whl/rocm6.4");
  // No ROCm wheels exist for Windows; an AMD card there runs on CPU torch.
  assert.equal(torchIndexUrl(amdWindows), "https://download.pytorch.org/whl/cpu");
  assert.equal(torchIndexUrl(cpuOnly), "https://download.pytorch.org/whl/cpu");
  // macOS ships MPS in the default PyPI wheels.
  assert.equal(torchIndexUrl(mac), null);
});

test("only a Python torch has builds for is used", () => {
  assert.deepEqual(parsePythonVersion("3.14\n"), [3, 14]);
  assert.deepEqual(parsePythonVersion("Python 3.12.7"), [3, 12]);
  assert.equal(parsePythonVersion(""), null);
  assert.ok(pythonSupported([3, 10]));
  assert.ok(pythonSupported([3, 13]));
  assert.ok(pythonSupported([3, 14]));
  assert.ok(!pythonSupported([3, 9]), "macOS's own Python is too old");
  assert.ok(!pythonSupported([3, 15]));
  assert.ok(!pythonSupported([2, 7]));
  assert.ok(!pythonSupported(null));
});

test("a versioned Python is tried before the bare name", () => {
  const linux = pythonCandidates("linux").map((c) => [c.bin, ...c.args].join(" "));
  assert.equal(linux[0], "python3.13");
  assert.ok(linux.indexOf("python3.12") < linux.indexOf("python3"));
  assert.deepEqual(linux.slice(-2), ["python3", "python"]);
  const windows = pythonCandidates("win32").map((c) => [c.bin, ...c.args].join(" "));
  assert.equal(windows[0], "py -3.13");
  assert.ok(windows.includes("py -3.10"));
  assert.deepEqual(windows.slice(-2), ["python", "py"]);
});

test("the py launcher's version flag reaches the venv command", () => {
  const venv = installCommands("C:\\r", { bin: "py", args: ["-3.12"] }, { ...nvidiaPc, platform: "win32" })[1];
  assert.equal(venv.bin, "py");
  assert.deepEqual(venv.args.slice(0, 3), ["-3.12", "-m", "venv"]);
});

test("install commands pin the tag and route pip through the venv", () => {
  const commands = installCommands("/root", "python3", nvidiaPc);
  assert.equal(commands.length, 4);
  const [clone, venv, torch, reqs] = commands;
  assert.equal(clone.bin, "git");
  assert.ok(clone.args.includes(COMFY_TAG));
  assert.ok(clone.args.includes("--depth"));
  assert.ok(clone.args.some((arg) => arg.endsWith("/ComfyUI")));
  assert.equal(venv.bin, "python3");
  assert.deepEqual(venv.args, ["-m", "venv", "/root/venv"]);
  assert.equal(torch.bin, "/root/venv/bin/python");
  assert.ok(torch.args.join(" ").includes("--index-url https://download.pytorch.org/whl/cu126"));
  assert.equal(reqs.bin, "/root/venv/bin/python");
  assert.ok(reqs.args.join(" ").endsWith("/root/ComfyUI/requirements.txt"));
});

test("mac installs default torch wheels with no extra index", () => {
  const torch = installCommands("/root", "python3", mac)[2];
  assert.ok(!torch.args.includes("--index-url"));
  assert.ok(torch.args.includes("torch"));
});

test("windows uses the Scripts venv layout", () => {
  assert.ok(venvPython("C:\\r", "win32").endsWith("python.exe"));
  assert.ok(venvPython("C:\\r", "win32").includes("Scripts"));
  assert.equal(venvPython("/r", "linux"), "/r/venv/bin/python");
});

test("the curated checkpoint is a pinned ungated SDXL file", () => {
  assert.ok(
    CHECKPOINT.url.startsWith("https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/"),
  );
  assert.ok(CHECKPOINT.file.endsWith(".safetensors"));
  assert.match(CHECKPOINT.sha256, /^[0-9a-f]{64}$/);
  assert.ok(CHECKPOINT.sizeGb > 6 && CHECKPOINT.sizeGb < 8);
});

// A ComfyUI the player runs themselves: the portable build or a hand install
// on 8188, the ComfyUI Desktop app on 8000. One player with their own was
// sent through the app's 15 GB install, which failed installing torch.
const comfyStats = { system: { os: "nt", comfyui_version: "0.3.60" }, devices: [{ name: "cuda:0 NVIDIA GeForce RTX 4070" }] };

function answering(byOrigin) {
  return async (url) => {
    const origin = new URL(String(url)).origin;
    if (!(origin in byOrigin)) throw new Error("connect ECONNREFUSED");
    return { ok: true, status: 200, json: async () => byOrigin[origin] };
  };
}

async function withFetch(impl, run) {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    await run();
  } finally {
    globalThis.fetch = oldFetch;
  }
}

const freshRoot = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "odm-comfy-")), "comfy");

test("a ComfyUI is told from another server by its system stats", () => {
  assert.ok(looksLikeComfy(comfyStats));
  assert.ok(!looksLikeComfy({ detail: "Not Found" }), "a FastAPI app on 8000");
  assert.ok(!looksLikeComfy({ system: "up" }));
  assert.ok(!looksLikeComfy(null));
  assert.deepEqual([...OUTSIDE_ORIGINS], ["http://127.0.0.1:8188", "http://127.0.0.1:8000"]);
});

test("ComfyUI Desktop's port is found, and another server there is not taken for it", async () => {
  const comfy = new ComfyManager(freshRoot(), () => {});
  await withFetch(answering({ "http://127.0.0.1:8000": comfyStats }), async () => {
    assert.equal(await comfy.findOutside(), "http://127.0.0.1:8000");
  });
  await withFetch(answering({ "http://127.0.0.1:8188": comfyStats, "http://127.0.0.1:8000": comfyStats }), async () => {
    assert.equal(await comfy.findOutside(), "http://127.0.0.1:8188", "ComfyUI's own default first");
  });
  await withFetch(answering({ "http://127.0.0.1:8000": { detail: "Not Found" } }), async () => {
    assert.equal(await comfy.findOutside(), null);
  });
});

test("the app's install refuses while the player's own ComfyUI runs", async () => {
  const comfy = new ComfyManager(freshRoot(), () => {});
  await withFetch(answering({ "http://127.0.0.1:8000": comfyStats }), async () => {
    await assert.rejects(comfy.install(nvidiaPc, () => {}), /already runs on this computer at http:\/\/127\.0\.0\.1:8000/);
  });
  assert.match(comfy.status().error, /Use that one/);
});

test("the player's choice of their own ComfyUI is remembered, and refused when none answers", async () => {
  const root = freshRoot();
  const comfy = new ComfyManager(root, () => {});
  assert.equal(comfy.outsideChoice(), "");
  await withFetch(answering({}), async () => {
    await assert.rejects(comfy.useOutside(), /No ComfyUI answers/);
  });
  assert.equal(comfy.outsideChoice(), "");
  await withFetch(answering({ "http://127.0.0.1:8188": comfyStats }), async () => {
    assert.equal(await comfy.useOutside(), "http://127.0.0.1:8188");
  });
  assert.equal(comfy.outsideChoice(), "http://127.0.0.1:8188", "the world's start leaves theirs wired");
  assert.equal(comfy.logFile, path.join(root, "comfy.log"));
});
