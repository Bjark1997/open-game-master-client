// How either app lets the host into the world it runs on this device,
// without a form. Shared by the desktop shell (src/main/local-owner.ts) and
// the phone (mobile/src/local-world.ts), which used to decide this each in
// their own way.
//
// The host never chose a password for this world: the app made one up and
// keeps it, and the world's setup code (worked out from the world's own
// database key, which only this device holds) proves the app is the host.
// So a sign-in form here is a dead end nobody can answer. Every failure
// that used to end on one is handled before it:
//
// - The world did not answer (a slow start on Windows while Defender reads
//   every file, a request that timed out, a busy password queue): the app
//   waits and tries again, and in the end says the world is slow to wake.
//   Nothing is replaced on a guess.
// - The stored session and the kept password do not open the world (the
//   keychain could not read them back, the saved-servers file was lost or
//   unreadable, the password was changed inside the game, the host reset
//   their own account): the setup code sets a new made-up password for the
//   world's owner. This no longer needs the old password to be readable.
// - The world has no owner yet: the caller makes one.
//
// Only a world that answered and refused even the setup code is "refused"
// (an owner account deleted by another admin, a world too old to offer the
// way back). That is the one case left for a form.

export interface OwnerGrant {
  token: string;
  expiresAt: string;
  username: string;
}

// "rejected": the world answered and does not know the session.
// "unreachable": nothing answered in time.
export type OwnSessionState = "ok" | "rejected" | "unreachable";

export interface OwnWorldDeps {
  // The stored session token, or null (absent, expired, undecryptable).
  token(): string | null | Promise<string | null>;
  sessionState(token: string): Promise<OwnSessionState>;
  // The kept profile: its name and the password the app made up for it
  // (null when there is none or it cannot be read back).
  profile():
    | { username: string; secret: string | null }
    | null
    | Promise<{ username: string; secret: string | null } | null>;
  // Each throws on failure, with the HTTP `status` on the error whenever
  // the world answered.
  login(username: string, password: string): Promise<OwnerGrant>;
  // Sets a new password for the world's owner with the app's setup code
  // and signs in with it. Absent when this app cannot (no setup code).
  // An empty username lets the world name its owner.
  recover?(username: string, password: string): Promise<OwnerGrant>;
  // Whether the running world has no account yet; null when it did not say.
  awaitsOwner(): Promise<boolean | null>;
  // Keeps a name and made-up password before the world hears them, so a
  // lost answer still leaves the app holding the password it sent.
  hold(username: string, secret: string): void | Promise<void>;
  // Keeps a session and the password behind it.
  adopt(grant: OwnerGrant, secret: string): void | Promise<void>;
  mintSecret(): string;
  wait?(ms: number): Promise<void>;
  now?(): number;
}

export type OwnWorldEntry =
  | { kind: "session"; token: string }
  | { kind: "no-owner" }
  | { kind: "unreachable" }
  | { kind: "refused"; reason: string };

export interface OwnWorldPatience {
  // How long a world that does not answer is waited for, in all.
  patienceMs?: number;
  // The pause between tries.
  retryMs?: number;
}

// A world that starts slowly (Windows Defender scanning a fresh install, a
// cold disk) has been seen to take well over a minute to answer its first
// requests.
export const OWN_WORLD_PATIENCE_MS = 120_000;
export const OWN_WORLD_RETRY_MS = 2_000;

// What the host is told when their world never answered.
export const WORLD_WAKING_SLOWLY =
  "Your world is taking longer than usual to wake. Nothing is lost: try again in a moment.";

// A refusal the world gave: a 4xx. A 5xx (a busy password queue, a crash
// mid-request) or no answer at all is a world that may yet say yes.
//
// A 429 is a refusal too, not a wait. /api/auth/token answers it only
// once the owner's name has failed its password five times, for up to 15
// minutes, and /api/auth/recover-owner has no throttle and lifts that lock
// (recordPasswordSuccess): the setup code lets the host in at once, where
// waiting out the lock told them their world was slow to wake. A 400 is
// a refusal as well: a profile held with no name while a recovery's answer
// was lost cannot sign in, and recovery is what names the owner again.
export function worldRefused(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

// Retry-After accepts either seconds or an HTTP date. The busy password
// queue (a 503) sends one.
export function retryAfterMs(value: string | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed) * 1000;
    return Number.isFinite(ms) ? ms : undefined;
  }
  const date = Date.parse(trimmed);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

function reasonOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Your world would not let this device back in.";
}

async function attempt(deps: OwnWorldDeps, delay: (ms: number) => void): Promise<OwnWorldEntry> {
  const noteRetry = (error: unknown) => {
    const value = (error as { retryAfter?: string } | null)?.retryAfter;
    const ms = retryAfterMs(value, (deps.now ?? Date.now)());
    if (ms !== undefined) delay(ms);
  };
  // Whether any step went unanswered: the world may be still waking, and
  // nothing should be replaced on a guess.
  let unanswered = false;

  const token = await deps.token();
  if (token) {
    const state = await deps.sessionState(token);
    if (state === "ok") return { kind: "session", token };
    if (state === "unreachable") unanswered = true;
  }

  const kept = await deps.profile();
  if (kept?.secret) {
    try {
      const grant = await deps.login(kept.username, kept.secret);
      await deps.adopt(grant, kept.secret);
      return { kind: "session", token: grant.token };
    } catch (error) {
      if (!worldRefused(error)) {
        unanswered = true;
        noteRetry(error);
      }
    }
  }

  const awaits = await deps.awaitsOwner();
  if (awaits === null) return { kind: "unreachable" };
  if (awaits) return { kind: "no-owner" };
  if (unanswered) return { kind: "unreachable" };

  // The world has its owner, it answered, and nothing the app keeps opens
  // it. The setup code is the way back; it needs nothing from the keychain.
  if (!deps.recover) {
    return { kind: "refused", reason: "This app cannot let you back into your world. Update the app." };
  }
  const username = kept?.username ?? "";
  const secret = deps.mintSecret();
  await deps.hold(username, secret);
  try {
    const grant = await deps.recover(username, secret);
    await deps.adopt(grant, secret);
    return { kind: "session", token: grant.token };
  } catch (error) {
    if (!worldRefused(error)) {
      noteRetry(error);
      return { kind: "unreachable" };
    }
    // The world set nothing, so the password kept before is put back: it
    // may still be the account's.
    if (kept?.secret) await deps.hold(kept.username, kept.secret);
    return { kind: "refused", reason: reasonOf(error) };
  }
}

// A session for the owner of the running world, waiting out a world that
// does not answer yet.
export async function enterOwnWorld(deps: OwnWorldDeps, patience: OwnWorldPatience = {}): Promise<OwnWorldEntry> {
  const now = deps.now ?? (() => Date.now());
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + (patience.patienceMs ?? OWN_WORLD_PATIENCE_MS);
  const retryMs = patience.retryMs ?? OWN_WORLD_RETRY_MS;
  for (;;) {
    let serverDelay = 0;
    const entry = await attempt(deps, (ms) => { serverDelay = Math.max(serverDelay, ms); });
    const pause = Math.max(retryMs, serverDelay);
    if (entry.kind !== "unreachable" || now() >= deadline || pause > deadline - now()) return entry;
    await wait(pause);
  }
}
