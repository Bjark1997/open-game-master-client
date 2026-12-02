// How the desktop shell brings the device world's owner in without a form:
// the shared entry (src/shared/own-world.ts: the stored session, the kept
// password, the setup code, and patience with a world slow to answer),
// plus the owner's profile made here on a world that has none yet.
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
  | { kind: "unreachable" }
  | { kind: "refused"; reason: string };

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

// A session for the owner of the running world, or the owner made now.
export async function enterLocalWorld(deps: LocalOwnerDeps, patience?: OwnWorldPatience): Promise<LocalEntry> {
  const entry = await enterOwnWorld(deps, patience);
  if (entry.kind === "no-owner") return { kind: "created", grant: await provisionOwner(deps) };
  return entry;
}
