#!/bin/sh
# Notarises, staples and verifies a signed LiOS-Surf .dmg. RUN BY HAND on the release Mac, after a signed build
# (LIOS_SIGN_IDENTITY=... node scripts/tauri-build.mjs). The build never calls this, CI never calls this.
#
#   APPLE_ID=<apple id email>  TEAM_ID=<10-character team id>  NOTARY_PROFILE=<keychain profile name> \
#     sh scripts/release/notarize.sh "target/release/bundle/dmg/LiOS-Surf_0.1.0_aarch64.dmg"
#
# First time only, store the credential in the login keychain (it asks for an app-specific password on the terminal; the password is
# never in this script, a file or the shell history):
#   APPLE_ID=... TEAM_ID=... NOTARY_PROFILE=... sh scripts/release/notarize.sh --store-credentials
#
# The three values are PLACEHOLDERS: unset, empty, or still in <angle brackets> means this script refuses and says which.
# It holds no secret. Windows is not covered here (see docs/RELEASE-CHECKLIST.md).
set -eu

missing=""
for name in APPLE_ID TEAM_ID NOTARY_PROFILE; do
  eval "value=\${$name:-}"
  case "$value" in
    ""|"<"*|*"<"*">"*|YOUR_*|your_*) echo "notarize: $name is not set (it is a placeholder; give it a real value)" >&2; missing="$missing $name" ;;
  esac
done
[ -z "$missing" ] || { echo "notarize: refusing to run; missing:$missing" >&2; exit 2; }

if [ "${1:-}" = "--store-credentials" ]; then
  # Interactive: notarytool asks for the app-specific password itself.
  exec xcrun notarytool store-credentials "$NOTARY_PROFILE" --apple-id "$APPLE_ID" --team-id "$TEAM_ID"
fi

dmg="${1:-}"
[ -n "$dmg" ] || { echo "usage: sh scripts/release/notarize.sh <file.dmg>   (or --store-credentials)" >&2; exit 2; }
[ -f "$dmg" ] || { echo "notarize: no such file: $dmg" >&2; exit 2; }
command -v xcrun >/dev/null 2>&1 || { echo "notarize: xcrun not found (needs Xcode command line tools, on a Mac)" >&2; exit 2; }

# Nothing goes to Apple unless the thing inside is already signed the way the notary service wants.
mount=$(mktemp -d)
trap 'hdiutil detach "$mount" -quiet >/dev/null 2>&1 || true; rmdir "$mount" 2>/dev/null || true' EXIT
hdiutil attach "$dmg" -nobrowse -readonly -mountpoint "$mount" -quiet
app=$(find "$mount" -maxdepth 1 -name '*.app' | head -1)
[ -n "$app" ] || { echo "notarize: no .app inside $dmg" >&2; exit 1; }
codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv "$app" 2>&1 | grep -q 'flags=.*runtime' || { echo "notarize: the app was not signed with the hardened runtime" >&2; exit 1; }
codesign -dv "$app" 2>&1 | grep -q "TeamIdentifier=$TEAM_ID" || { echo "notarize: the app is not signed by team $TEAM_ID" >&2; exit 1; }
hdiutil detach "$mount" -quiet; trap - EXIT; rmdir "$mount" 2>/dev/null || true

xcrun notarytool submit "$dmg" --keychain-profile "$NOTARY_PROFILE" --wait
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl -a -t open --context context:primary-signature -vv "$dmg"
echo "notarize: done. Now verify the app on a Mac that has never seen it (docs/RELEASE-CHECKLIST.md, step 6)."
