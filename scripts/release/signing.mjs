// The signing step of a macOS build, as pure decisions (tested in signing.test.mjs). tauri-build.mjs performs them.
//
// Signing is OFF unless LIOS_SIGN_IDENTITY names a "Developer ID Application: ..." identity in the keychain. Off is the default:
// the bundle is only sealed ad hoc (nobody's name on it), and any APPLE_* variable left in the shell cannot turn signing (or Tauri's own notarisation)
// on by accident. Notarisation is never done by the build: it is scripts/release/notarize.sh, run by hand.
//
// What is signed, inside-out, BEFORE the app:
//   1. the engine's native add-on (pi_natives.*.node)  with our identity, hardened runtime, trusted timestamp
//   2. the gateway (Resources/gateway/lios-gateway)    same
//   3. git (Resources/git/bin/git, the History tab's program) same
//   4. lios-link (Resources/team, the team part's direct line) same; its checksum is taken after that (scripts/stage-team.mjs)
//   5. the app itself, by Tauri (APPLE_SIGNING_IDENTITY), with src-tauri/Entitlements.plist
// What is NOT re-signed: the engine (Resources/engine/lios-core). The host checks the engine's SHA-256 against the pin at every start
// (crates/lios-engine/src/pin.rs), and signing rewrites the file, so re-signing would make the app refuse to start its own engine.
// It already carries upstream's Developer ID signature, hardened runtime, timestamp and the entitlements a Bun executable needs.

export const NOTARY_VARIABLES = ["APPLE_ID", "APPLE_PASSWORD", "APPLE_TEAM_ID", "APPLE_API_KEY", "APPLE_API_ISSUER", "APPLE_API_KEY_PATH"];

/** `{ enabled, identity }` from the environment. A placeholder such as "<identity>" or an empty value means off. */
export function signingConfig(env) {
  const identity = (env.LIOS_SIGN_IDENTITY ?? "").trim();
  const placeholder = identity === "" || /^[<[].*[>\]]$/.test(identity) || /^(your|todo|changeme|placeholder)/i.test(identity);
  return placeholder ? { enabled: false, identity: "" } : { enabled: true, identity };
}

/** The environment the Tauri build runs in: signing identity only when signing is on, and never a notarisation credential. */
export function tauriEnv(env, config, platform = process.platform) {
  const out = { ...env };
  for (const name of [...NOTARY_VARIABLES, "APPLE_SIGNING_IDENTITY", "APPLE_CERTIFICATE", "APPLE_CERTIFICATE_PASSWORD"]) delete out[name];
  if (config.enabled) out.APPLE_SIGNING_IDENTITY = config.identity;
  else if (platform === "darwin") out.APPLE_SIGNING_IDENTITY = "-"; // no identity: the whole bundle is still sealed (ad hoc), so a changed file inside it shows
  return out;
}

/** The `codesign` arguments for one nested file: hardened runtime and a trusted timestamp (the notary service requires both). */
export function codesignArgs(identity, file, entitlements) {
  return ["--force", "--options", "runtime", "--timestamp", "--sign", identity, ...(entitlements ? ["--entitlements", entitlements] : []), file];
}

/** The nested files to sign before the app, in order. `engine` is deliberately absent (see above). */
export function nestedFiles({ natives, gateway, git }) {
  return [natives, gateway, git].filter(Boolean);
}
