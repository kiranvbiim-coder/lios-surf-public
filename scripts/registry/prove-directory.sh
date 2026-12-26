#!/bin/sh
# Builds a test registry and runs a directory window scenario against the bridge app, under the build lock.
# Usage: scripts/registry/prove-directory.sh first-run|directory|shots   (finance + notes registry)
#        scripts/registry/prove-directory.sh cancel|resume|lowdisk|update|older|refusals|restart|settings   (small notes registry)
# Env: THEME=light|dark, SHOTS=<folder> keep screenshots. Optional second argument: port.
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$ROOT" || exit 2
SCEN=${1:?scenario}; PORT=${2:-8765}
stop_servers() { pkill -f "registry/serve.mjs .* --port $PORT" 2>/dev/null; }
stop_servers
OUT=$(mktemp -d /tmp/lios-registry.XXXXXX)
case "$SCEN" in
  first-run|directory|shots) sh scripts/registry/make-test-registry.sh "$OUT" --base-url "http://127.0.0.1:$PORT/" > /tmp/lios-registry-make.log 2>&1 || { cat /tmp/lios-registry-make.log; exit 2; } ;;
  lowdisk) sh scripts/registry/make-notes-registry.sh "$OUT" --base-url "http://127.0.0.1:$PORT/" --pad-mb 400 > /tmp/lios-registry-make.log 2>&1 || { cat /tmp/lios-registry-make.log; exit 2; } ;;
  *) sh scripts/registry/make-notes-registry.sh "$OUT" --base-url "http://127.0.0.1:$PORT/" > /tmp/lios-registry-make.log 2>&1 || { cat /tmp/lios-registry-make.log; exit 2; } ;;
esac
if [ "$SCEN" = settings ]; then unset LIOS_REGISTRY_URL LIOS_REGISTRY_TRUST; else export LIOS_REGISTRY_URL="http://127.0.0.1:$PORT/" LIOS_REGISTRY_TRUST="$OUT/trust.txt"; fi
[ "$SCEN" = lowdisk ] && export LIOS_TEST_FREE_BYTES=300000000
case "$SCEN" in directory) F=ui-directory.mjs;; first-run) F=first-run.mjs;; *) F="ui-directory-$SCEN.mjs";; esac
scripts/window/run-locked.sh "$F" "$OUT" "$PORT"; code=$?
stop_servers; pkill -f "debug/bundle/macos/LiOS-Surf.app" 2>/dev/null
rm -rf "$OUT"; exit $code
