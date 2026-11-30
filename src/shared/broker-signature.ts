// Signs a request to the tunnel broker when this is one of the project's
// own releases.
//
// The broker (workers/tunnel-broker in the server repo) runs on the
// project's Cloudflare account, and anything built from this repository
// calls it by default, a renamed fork included. The release workflow gives
// its builds a key the source never holds (src/shared/build-key.ts); with
// it the broker can keep named addresses, room codes and the voice relay
// for the builds that sign. The scheme and its limits are written up beside
// the broker's own reader, src/signature.js there.
//
// A build with no key sends no header and is served for as long as the
// broker lets unsigned callers in. After that it shares through a quick
// tunnel, as it does whenever the broker cannot help, and a fork points
// DEFAULT_BROKER_URL at a broker of its own.
//
// Web Crypto, not node:crypto: the desktop's main process and the Android
// web view both run this file.
import { BROKER_BUILD_KEY } from "./build-key";

export const SIGNATURE_HEADER = "x-build-signature";
const KEY_SHAPE = /^([a-z0-9-]{1,24})\.([A-Za-z0-9_-]{32,128})$/;

// `v1:<key id>:<unix seconds>:<hex>`: an HMAC-SHA256 over the version, the
// time, the method and the path. "" for no key or one that is not
// `<id>.<secret>`.
export async function buildSignature(key: string, method: string, url: string, now = Date.now()): Promise<string> {
  const match = KEY_SHAPE.exec(key.trim());
  if (!match) return "";
  const seconds = Math.floor(now / 1000);
  const encoder = new TextEncoder();
  const hmac = await crypto.subtle.importKey("raw", encoder.encode(match[2]), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const digest = await crypto.subtle.sign(
    "HMAC",
    hmac,
    encoder.encode(`v1\n${seconds}\n${method.toUpperCase()}\n${new URL(url).pathname}`),
  );
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `v1:${match[1]}:${seconds}:${hex}`;
}

// The headers for one broker request, with this build's signature added
// when it has a key. Never throws: a request that cannot be signed goes out
// as it always did, and sharing does not depend on it.
export async function signedHeaders(
  method: string,
  url: string,
  headers: Record<string, string> = {},
  key = BROKER_BUILD_KEY,
): Promise<Record<string, string>> {
  try {
    const signature = await buildSignature(key, method, url);
    return signature ? { ...headers, [SIGNATURE_HEADER]: signature } : headers;
  } catch {
    return headers;
  }
}
