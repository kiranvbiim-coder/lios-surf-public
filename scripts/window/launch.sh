#!/bin/sh
# Starts the bridge build of the app on a throwaway HOME with a clean environment (no demo variables, no keys) and
# prints the HOME. Usage: scripts/window/launch.sh   (then: node scripts/window/first-run.mjs "$(cat /tmp/.lios-window-home)" <registry folder> <port>; LIOS_REGISTRY_URL / LIOS_REGISTRY_TRUST pass through)
APP="${CARGO_TARGET_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/target}/debug/bundle/macos/LiOS-Surf.app/Contents/MacOS/lios-desktop"
[ -x "$APP" ] || { echo "no bridge build; run: node scripts/tauri-build.mjs --bridge"; exit 2; }
H=$(mktemp -d); echo "$H" > /tmp/.lios-window-home
echo "throwaway HOME: $H"
exec env -i HOME="$H" TMPDIR="${TMPDIR:-/tmp}" PATH="/usr/bin:/bin:/usr/sbin:/sbin" LIOS_TEST_BRIDGE=1 LIOS_SEVERAL="${LIOS_SEVERAL:-1}" LIOS_NATIVES_DIR="${LIOS_NATIVES_DIR:-$HOME/Desktop/lios-surf/.engine/natives}" LIOS_DEV_SECRET_STORE=memory ${LIOS_REGISTRY_URL:+LIOS_REGISTRY_URL="$LIOS_REGISTRY_URL"} ${LIOS_REGISTRY_TRUST:+LIOS_REGISTRY_TRUST="$LIOS_REGISTRY_TRUST"} ${LIOS_TEST_FREE_BYTES:+LIOS_TEST_FREE_BYTES="$LIOS_TEST_FREE_BYTES"} ${LIOS_DEV_TRUST_KEYS:+LIOS_DEV_TRUST_KEYS="$LIOS_DEV_TRUST_KEYS"} ${HTTPS_PROXY:+HTTPS_PROXY="$HTTPS_PROXY"} ${NODE_EXTRA_CA_CERTS:+NODE_EXTRA_CA_CERTS="$NODE_EXTRA_CA_CERTS"} "$APP"
