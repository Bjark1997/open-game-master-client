// How the desktop shell brings the device world's owner in without a form:
// the shared entry (src/shared/own-world.ts: the stored session, the kept
// password, the setup code, and patience with a world slow to answer),
// plus the owner's profile made here on a world that has none yet.
//
// A world the player enters with no owner yet asks for the name the table
// will know them by, as the phone does (needs-name). It used to be made
// under the computer's account name, so every Steam Deck host sat at the
// table as "deck". Only the world transfer, whose import replaces the
// owner anyway, still makes one under that name without asking.
//
// Whether the world has an owner is asked of the running world itself
// (needsSetup on /api/auth/providers), not judged by its database file. A
// first start that timed out (a slow disk, an antivirus reading every file),
// sharing, or the AI setup can each leave a database behind before the
// owner's account exists.
//
// The profile's name and password are kept before the world hears them, so
// a registration whose answer, or the sign-in after it, is lost leaves the
// shell holding the password of the account it made, and the next entry
// signs in with it.
import { enterOwnWorld, type OwnWorldDeps, type OwnWorldPatience } from "../shared/own-world";
import type { TokenGrant } from "./odm-api";

export interface LocalOwnerDeps extends OwnWorldDeps {
  profile(): { username: string; secret: string | null } | null;
  hold(username: string, secret: string): void;
  login(username: string, password: string): Promise<TokenGrant>;
  // Registers the world's first account with the shell's setup code.
  register(username: string, password: string): Promise<TokenGrant>;
  recover(username: string, password: string): Promise<TokenGrant>;
  adopt(grant: TokenGrant, secret: string): void;
  profileName(): string;
}

export type LocalEntry =
  | { kind: "session"; token: string }
  | { kind: "created"; grant: TokenGrant }
  | { kind: "needs-name" }
  | { kind: "unreachable" }
  | { kind: "refused"; reason: string };

export interface LocalEntryOptions {
  // The player is there to answer: a world with no owner yet asks their
  // name rather than taking the computer's.
  askName?: boolean;
}

// Makes the owner's profile. A name and password an earlier attempt kept are
// used again, so the account is the one the shell can sign in to.
export async function provisionOwner(deps: LocalOwnerDeps): Promise<TokenGrant> {
  const kept = deps.profile();
  const username = kept?.username || deps.profileName();
  const secret = kept?.secret || deps.mintSecret();
  deps.hold(username, secret);
  const grant = await deps.register(username, secret);
  deps.adopt(grant, secret);
  return grant;
}

// Makes the owner's profile under the name the player gave, with a
// password the app makes up and keeps. One an earlier attempt kept for the
// same name is used again, so a registration whose answer was lost is the
// account the shell can sign in to.
export async function nameOwner(deps: LocalOwnerDeps, username: string): Promise<TokenGrant> {
  const kept = deps.profile();
  const secret = (kept?.username === username && kept.secret) || deps.mintSecret();
  deps.hold(username, secret);
  const grant = await deps.register(username, secret);
  deps.adopt(grant, secret);
  return grant;
}

// A session for the owner of the running world, the owner made now, or,
// with `askName`, word that the player should name them.
export async function enterLocalWorld(
  deps: LocalOwnerDeps,
  patience?: OwnWorldPatience,
  options: LocalEntryOptions = {},
): Promise<LocalEntry> {
  const entry = await enterOwnWorld(deps, patience);
  if (entry.kind !== "no-owner") return entry;
  if (options.askName) return { kind: "needs-name" };
  return { kind: "created", grant: await provisionOwner(deps) };
}
