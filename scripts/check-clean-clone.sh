#!/bin/sh
# Proves HEAD builds from a clean checkout: clones it to a temp folder, runs the release source gates and `cargo check --workspace`
# there (sharing this checkout's target folder: dependencies are reused, only our own crates rebuild, little extra disk).
# Usage: scripts/check-clean-clone.sh   (hold the build lock yourself: lockf /tmp/lios-build.lock scripts/check-clean-clone.sh)
ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
git clone -q --local "$ROOT" "$T/lios-pi" || exit 2
cd "$T/lios-pi" || exit 2
echo "clean clone of $(git rev-parse --short HEAD) at $T/lios-pi"
code=0
sh scripts/check-release-clean.sh /dev/null >/tmp/.clone-gate.log 2>&1; grep -q "unfinished stub" /tmp/.clone-gate.log && { cat /tmp/.clone-gate.log; code=1; }
CARGO_TARGET_DIR="$ROOT/target" cargo check --workspace --offline > /tmp/.clone-check.log 2>&1 || { tail -15 /tmp/.clone-check.log; echo "FAIL: cargo check failed in the clean clone"; code=1; }
[ -d "$ROOT/node_modules" ] && ln -s "$ROOT/node_modules" node_modules && npx tsc --noEmit || { echo "FAIL: tsc in the clean clone"; code=1; }
rm -rf "$T"
[ $code = 0 ] && echo "OK: HEAD builds from a clean checkout" || echo "FAIL: see above"
exit $code
