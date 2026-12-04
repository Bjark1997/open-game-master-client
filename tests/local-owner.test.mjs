import assert from "node:assert/strict";
import test from "node:test";
import { enterLocalWorld, nameOwner } from "../dist/main/local-owner.js";

// The device world's owner, against a fake store and world. `accounts` is
// what the world holds (the first is its owner). `down` is how many more
// requests go unanswered before the world wakes (a slow start on Windows);
// every unanswered request throws with no status, as the shell's api() does.
function harness({
  profile = null,
  token = null,
  sessions = [],
  accounts = {},
  down = 0,
  registerFails = false,
  canRecover = true,
  busyLogins = 0,
} = {}) {
  let kept = profile;
  let storedToken = token;
  let asleep = down;
  let busy = busyLogins;
  let clock = 0;
  const calls = [];
  const world = { accounts: { ...accounts }, sessions: new Set(sessions) };
  const unanswered = () => Object.assign(new Error("Could not reach the world."), { status: undefined });
  const refused = (status, message) => Object.assign(new Error(message), { status });
  const answers = () => {
    if (asleep > 0) {
      asleep -= 1;
      return false;
    }
    return true;
  };
  const grant = (username) => {
    const tok = `tok-${username}-${calls.length}`;
    world.sessions.add(tok);
    return { token: tok, expiresAt: "2030-01-01T00:00:00.000Z", username };
  };
  const deps = {
    token: () => storedToken,
    sessionState: async (tok) => {
      calls.push("me");
      if (!answers()) return "unreachable";
      return world.sessions.has(tok) ? "ok" : "rejected";
    },
    profile: () => kept,
    login: async (username, password) => {
      calls.push(`login:${username}`);
      if (!answers()) throw unanswered();
      if (busy > 0) {
        busy -= 1;
        throw refused(503, "The server is busy.");
      }
      if (world.accounts[username] !== password) throw refused(401, "Wrong username or password.");
      return grant(username);
    },
    register: async (username, password) => {
      calls.push(`register:${username}`);
      if (Object.keys(world.accounts).length) throw refused(409, "This server has just been set up. Log in instead.");
      world.accounts[username] = password;
      if (registerFails) throw new Error("The sign-in after it timed out.");
      return grant(username);
    },
    // The server's /api/auth/recover-owner: an empty or unknown-but-admin
    // name is the world's first admin, its owner.
    recover: async (username, password) => {
      calls.push(`recover:${username}`);
      if (!answers()) throw unanswered();
      const owner = Object.keys(world.accounts)[0];
      if (!canRecover) throw refused(404, "Not found.");
      if (!owner) throw refused(404, "This world has no owner yet.");
      world.accounts[owner] = password;
      return grant(owner);
    },
    awaitsOwner: async () => {
      calls.push("providers");
      if (!answers()) return null;
      return Object.keys(world.accounts).length === 0;
    },
    hold: (username, secret) => {
      calls.push(`hold:${username}`);
      kept = { username, secret };
      storedToken = null;
    },
    adopt: (g, secret) => {
      calls.push(`adopt:${g.username}`);
      kept = { username: g.username, secret };
      storedToken = g.token;
    },
    profileName: () => "kaleb",
    mintSecret: () => `minted-${calls.length}`,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
  };
  return { deps, calls, world, kept: () => kept, token: () => storedToken, clock: () => clock };
}

const sessionLike = (entry) => assert.equal(entry.kind, "session", `expected a session, got ${JSON.stringify(entry)}`);

test("a fresh world gets its owner made, with no form", async () => {
  const h = harness();
  const entered = await enterLocalWorld(h.deps);
  assert.equal(entered.kind, "created");
  assert.equal(entered.grant.username, "kaleb");
  assert.deepEqual(Object.keys(h.world.accounts), ["kaleb"]);
});

// Entering from the home screen: the player is there, so a world with no
// owner asks their name. Made under the computer's account name, every
// Steam Deck host sat at the table as "deck".
test("a fresh world entered by the player asks their name and makes nothing yet", async () => {
  const h = harness();
  assert.deepEqual(await enterLocalWorld(h.deps, undefined, { askName: true }), { kind: "needs-name" });
  assert.deepEqual(h.world.accounts, {});
  assert.equal(h.kept(), null);
});

test("a world made anew while a profile stayed kept asks the name again, not the old one", async () => {
  const h = harness({ token: "tok-old-world", profile: { username: "deck", secret: "old-world" } });
  assert.deepEqual(await enterLocalWorld(h.deps, undefined, { askName: true }), { kind: "needs-name" });
  assert.deepEqual(h.world.accounts, {});
});

test("the name the player gives makes the owner, with a password the app keeps", async () => {
  const h = harness();
  const grant = await nameOwner(h.deps, "Brakka");
  assert.equal(grant.username, "Brakka");
  assert.equal(h.world.accounts.Brakka, h.kept().secret, "the app holds the owner's password");
  h.calls.length = 0;
  sessionLike(await enterLocalWorld(h.deps, undefined, { askName: true }));
});

test("a named owner whose answer was lost signs in next time, and the same name again reuses its password", async () => {
  const h = harness({ registerFails: true });
  await assert.rejects(nameOwner(h.deps, "Brakka"), /timed out/);
  assert.equal(h.kept().username, "Brakka");
  sessionLike(await enterLocalWorld(h.deps, undefined, { askName: true }));
  assert.deepEqual(Object.keys(h.world.accounts), ["Brakka"]);
  // A refused name (taken, or not allowed) leaves the next try a fresh password.
  const again = harness({ profile: { username: "Brakka", secret: "held" } });
  await nameOwner(again.deps, "Brakka");
  assert.equal(again.world.accounts.Brakka, "held");
  const other = harness({ profile: { username: "deck", secret: "held" } });
  await nameOwner(other.deps, "Brakka");
  assert.notEqual(other.world.accounts.Brakka, "held", "another name never inherits a kept password");
});

test("a world whose database exists but has no account yet makes its owner (the timed-out first start)", async () => {
  const h = harness({ profile: { username: "brakka", secret: "kept-secret" } });
  const entered = await enterLocalWorld(h.deps);
  assert.equal(entered.kind, "created");
  assert.deepEqual(h.world.accounts, { brakka: "kept-secret" }, "the kept name and password are used again");
});

test("the profile is kept before the world hears of it, so a lost answer still signs in next time", async () => {
  const h = harness({ registerFails: true });
  await assert.rejects(enterLocalWorld(h.deps), /timed out/);
  assert.equal(h.kept().username, "kaleb");
  const entered = await enterLocalWorld(h.deps);
  sessionLike(entered);
  assert.equal(Object.keys(h.world.accounts).length, 1, "no second account is asked for");
});

test("a live token is used as it is, and an expired one renews from the kept password", async () => {
  const live = harness({ token: "tok-live", sessions: ["tok-live"], accounts: { kaleb: "s" } });
  assert.deepEqual(await enterLocalWorld(live.deps), { kind: "session", token: "tok-live" });
  const lapsed = harness({ token: "tok-old", profile: { username: "kaleb", secret: "s" }, accounts: { kaleb: "s" } });
  sessionLike(await enterLocalWorld(lapsed.deps));
  assert.equal(lapsed.world.accounts.kaleb, "s", "the password is not replaced when it still works");
});

// The lockouts players reported: each used to end on "Sign in to your
// local account", a form asking for a password the app made up and never
// showed.

test("the keychain cannot read the stored password back: the setup code lets the owner in", async () => {
  // Windows DPAPI or a Linux keyring that will not open: the store has the
  // profile's name but token() and the secret read as null.
  const h = harness({ profile: { username: "kaleb", secret: null }, accounts: { kaleb: "unreadable" } });
  sessionLike(await enterLocalWorld(h.deps));
  assert.ok(h.calls.includes("recover:kaleb"));
  assert.equal(h.world.accounts.kaleb, h.kept().secret, "the app now holds the owner's password");
  // And the next start signs straight in.
  h.calls.length = 0;
  sessionLike(await enterLocalWorld(h.deps));
  assert.equal(h.calls.some((call) => call.startsWith("recover")), false);
});

test("the saved-servers file was lost or unreadable this run: the world names its owner and lets them in", async () => {
  const h = harness({ profile: null, accounts: { kaleb: "theirs" } });
  sessionLike(await enterLocalWorld(h.deps));
  assert.ok(h.calls.includes("recover:"), "recovered with no name: the world's owner");
  assert.equal(h.kept().username, "kaleb");
  assert.equal(h.calls.some((call) => call.startsWith("register")), false, "no second account");
});

test("a password changed inside the game, or reset from Admin > Users (issue 909), lets the owner back in", async () => {
  const h = harness({ profile: { username: "kaleb", secret: "old" }, accounts: { kaleb: "temporary" } });
  sessionLike(await enterLocalWorld(h.deps));
  assert.equal(h.world.accounts.kaleb, h.kept().secret);
});

test("a world slow to wake after a restart is waited for, then entered, with nothing replaced", async () => {
  // Windows Defender reading a fresh install: the health check answered but
  // the next dozen requests time out.
  const h = harness({ token: "tok-live", sessions: ["tok-live"], profile: { username: "kaleb", secret: "s" }, accounts: { kaleb: "s" }, down: 12 });
  assert.deepEqual(await enterLocalWorld(h.deps), { kind: "session", token: "tok-live" });
  assert.equal(h.world.accounts.kaleb, "s");
  assert.equal(h.calls.some((call) => call.startsWith("recover")), false, "a silent world is never taken for a wrong password");
});

test("a world that never answers is reported as slow, never as a sign-in, and nothing is replaced", async () => {
  const h = harness({ token: "tok-live", sessions: ["tok-live"], profile: { username: "kaleb", secret: "s" }, accounts: { kaleb: "s" }, down: 1e9 });
  assert.deepEqual(await enterLocalWorld(h.deps, { patienceMs: 30_000, retryMs: 2_000 }), { kind: "unreachable" });
  assert.equal(h.clock() >= 30_000, true, "it waited out its patience");
  assert.deepEqual(h.kept(), { username: "kaleb", secret: "s" });
  assert.equal(h.token(), "tok-live", "the stored session is kept");
});

test("a busy password queue (503) is waited out, not taken for a refusal", async () => {
  const h = harness({ profile: { username: "kaleb", secret: "s" }, accounts: { kaleb: "s" }, busyLogins: 3 });
  sessionLike(await enterLocalWorld(h.deps));
  assert.equal(h.world.accounts.kaleb, "s");
  assert.equal(h.calls.some((call) => call.startsWith("recover")), false);
});

test("a recovery whose answer is lost keeps the new password, and the next entry gets in", async () => {
  const h = harness({ profile: { username: "kaleb", secret: null }, accounts: { kaleb: "unreadable" } });
  const recover = h.deps.recover;
  let lose = true;
  h.deps.recover = async (username, password) => {
    const result = await recover(username, password);
    if (lose) {
      lose = false;
      throw new Error("The answer was lost.");
    }
    return result;
  };
  sessionLike(await enterLocalWorld(h.deps));
  assert.equal(h.world.accounts.kaleb, h.kept().secret);
});

test("only a world that refuses even the setup code is left for a form, and the kept password is put back", async () => {
  const h = harness({ profile: { username: "kaleb", secret: "old" }, accounts: { kaleb: "temporary" }, canRecover: false });
  const entered = await enterLocalWorld(h.deps);
  assert.equal(entered.kind, "refused");
  assert.deepEqual(h.kept(), { username: "kaleb", secret: "old" });
  assert.equal(h.world.accounts.kaleb, "temporary");
});

// The world's sign-in answers 429 only after the owner's name failed its
// password five times, and keeps it up for as long as 15 minutes; the
// setup code lifts that lock (src/app/api/auth/recover-owner), so the host
// is let in at once rather than told their world is slow to wake.
test("a locked-out sign-in is let in by the setup code at once, not waited out", async () => {
  for (const retryAfter of ["60", "240", "900"]) {
    const h = harness({ profile: { username: "owner", secret: "stale" }, accounts: { owner: "kept" } });
    const login = h.deps.login;
    h.deps.login = async () => {
      h.calls.push("login:owner");
      throw Object.assign(new Error("Too many attempts."), { status: 429, retryAfter });
    };
    sessionLike(await enterLocalWorld(h.deps));
    assert.equal(h.clock(), 0, `no wait for a ${retryAfter}s lock`);
    assert.ok(h.calls.includes("recover:owner"));
    assert.equal(h.world.accounts.owner, h.kept().secret);
    h.deps.login = login;
  }
});

// hold() keeps an empty name before a recovery that names the owner; when
// that answer is lost the next start signs in with no name, and the world
// answers 400. Recovery names the owner again.
test("a profile held with no name is let back in by the setup code", async () => {
  const h = harness({ profile: { username: "", secret: "minted-lost" }, accounts: { owner: "changed" } });
  const login = h.deps.login;
  h.deps.login = async (username, ...rest) => {
    if (!username) {
      h.calls.push("login:");
      throw Object.assign(new Error("Invalid input."), { status: 400 });
    }
    return login(username, ...rest);
  };
  sessionLike(await enterLocalWorld(h.deps));
  assert.ok(h.calls.includes("recover:"));
  assert.equal(h.kept().username, "owner");
});

test("respects Retry-After from a busy world before signing in again", async () => {
  const h = harness({ profile: { username: "owner", secret: "kept" }, accounts: { owner: "kept" } });
  const login = h.deps.login;
  let first = true;
  h.deps.login = async (...args) => {
    if (first) { first = false; throw Object.assign(new Error("busy"), { status: 503, retryAfter: "5" }); }
    return login(...args);
  };
  sessionLike(await enterLocalWorld(h.deps, { patienceMs: 10000, retryMs: 100 }));
  assert.equal(h.clock(), 5000);
  assert.equal(h.world.accounts.owner, "kept");
  assert.equal(h.calls.some((call) => call.startsWith("recover")), false);
});

test("a Retry-After past the deadline ends the wait at once instead of hanging app start", async () => {
  const h = harness({ profile: { username: "owner", secret: "kept" }, accounts: { owner: "kept" } });
  h.deps.login = async () => { throw Object.assign(new Error("busy"), { status: 503, retryAfter: "99999999999" }); };
  assert.deepEqual(await enterLocalWorld(h.deps, { patienceMs: 5000, retryMs: 100 }), { kind: "unreachable" });
  assert.equal(h.clock(), 0);
  assert.equal(h.world.accounts.owner, "kept");
});

test("Retry-After dates are parsed and invalid values ignored", async () => {
  const { retryAfterMs } = await import("../dist/shared/own-world.js");
  const now = Date.parse("2030-01-01T00:00:00Z");
  assert.equal(retryAfterMs("12", now), 12000);
  assert.equal(retryAfterMs("Tue, 01 Jan 2030 00:00:05 GMT", now), 5000);
  assert.equal(retryAfterMs("Mon, 31 Dec 2029 23:59:00 GMT", now), 0);
  assert.equal(retryAfterMs("invalid", now), undefined);
  assert.equal(retryAfterMs(undefined, now), undefined);
});
