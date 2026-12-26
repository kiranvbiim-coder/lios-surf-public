#!/bin/sh
# Proves a build is a shipping build: no test bridge, no synthetic model. Usage: scripts/check-release-clean.sh <binary> [--expect-bridge]
# With --expect-bridge it checks the opposite (a positive control, so a passing "clean" result means something).
bin="$1"; [ -f "$bin" ] || { echo "no such binary: $bin"; exit 2; }
found=0
for needle in LIOS_TEST_BRIDGE bridge_result lios-fixture synthetic-not-a-secret __lios_answers signin-url.txt; do
  if strings -a "$bin" | grep -q "$needle"; then echo "contains: $needle"; found=1; fi
done
if [ "$2" = "--expect-bridge" ]; then
  [ $found = 1 ] && { echo "OK: the bridge build contains the bridge (control)"; exit 0; } || { echo "FAIL: control build has no bridge, so this check proves nothing"; exit 1; }
fi
# The full terminal is a support build only: neither the binary nor the built window may hold its commands or its library (design note L-patch-terminal).
ROOT=$(cd "$(dirname "$0")/.." && pwd)
for name in terminal_open terminal_write terminal_resize terminal_close open_in_terminal; do
  if strings -a "$bin" | grep -q "$name"; then echo "shipping binary holds a terminal command: $name"; found=1; fi
done
dist="${LIOS_DIST_DIR:-$ROOT/dist}"
if [ -d "$dist" ] && grep -rqE "terminal_open|terminal_write|open_in_terminal|xterm" "$dist"; then echo "the built window holds the terminal view or its commands (in $dist)"; found=1; fi
if [ -d "$dist" ]; then node "$ROOT/scripts/ci/gates.mjs" window-words "$dist" || found=1; fi
# limuria.com belongs to somebody else: mail, links and updates must never point there (ours is limuria.si).
strings -a "$bin" | grep -q "limuria\.com" && { echo "shipping binary names limuria.com, which is not ours"; found=1; }
if [ -d "$dist" ] && grep -rq "limuria\.com" "$dist"; then echo "the built window names limuria.com, which is not ours (in $dist)"; found=1; fi
# The engine's test hooks (cargo feature unverified-engine) are in neither the binary nor the shipping Cargo feature set.
strings -a "$bin" | grep -q "lios-test-hook:hold-event-pump" && { echo "shipping binary holds a test hook: lios-test-hook:hold-event-pump"; found=1; }
strings -a "$bin" | grep -q "LIOS_RECORD_FRAMES" && { echo "shipping binary holds a test hook: LIOS_RECORD_FRAMES"; found=1; }
node "$ROOT/scripts/ci/gates.mjs" release-features || found=1
# The host starts only the pinned or bundled engine: no development switch for another copy, no PATH search.
strings -a "$bin" | grep -q LIOS_ENGINE_PATH && { echo "shipping binary can be pointed at another engine: LIOS_ENGINE_PATH"; found=1; }
node "$ROOT/scripts/ci/gates.mjs" path-search || found=1
# No unfinished stubs may reach a shipping build (a stub that answers "not built" must not be in the source being shipped).
ROOT=$(cd "$(dirname "$0")/.." && pwd)
stubs=$(grep -rnE "NotBuilt|todo!\(|unimplemented!\(" "$ROOT/crates" "$ROOT/src-tauri/src" --include=*.rs 2>/dev/null | grep -v "/tests/" | head -5)
[ -n "$stubs" ] && { echo "unfinished stub in the source:"; echo "$stubs"; found=1; }
# A packaged macOS app must carry the engine's native add-on, signed with the app's identity (else macOS shows "Apple could not verify ...").
case "$bin" in
  */Contents/MacOS/*)
    app=$(dirname "$(dirname "$(dirname "$bin")")")
    node "$ROOT/scripts/ci/gates.mjs" bundle-natives "$app" || found=1 ;;
esac
[ $found = 0 ] && { echo "OK: shipping build is clean"; exit 0; } || { echo "FAIL: test code found in a shipping build"; exit 1; }
