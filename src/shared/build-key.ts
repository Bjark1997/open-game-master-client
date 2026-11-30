// The key this build signs its tunnel broker requests with
// (src/shared/broker-signature.ts), as `<id>.<secret>`.
//
// Empty here, and in anything built from a clone or a fork: the value is
// the OGM_BROKER_KEY repository secret, written into this file by the
// release workflow just before it builds (scripts/stamp-build-key.mjs). It
// is what lets the project's broker tell its own releases from a renamed
// copy that never changed the address, so it must never be committed; a
// test holds this file to the empty string.
export const BROKER_BUILD_KEY: string = "";
