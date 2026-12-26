#!/bin/sh
# Runs ONE window scenario end to end under the shared lock (one app on this 8 GB Mac at a time):
# launch a fresh app, wait for it, run the scenario with its arguments, always quit the app.
# Usage: scripts/window/run-locked.sh <scenario.mjs> <extra args for the scenario...>   (env THEME, SHOTS, KEEP_SHOT pass through)
cd "$(dirname "$0")/../.." || exit 2
SCEN="$1"; shift
exec lockf -k /tmp/lios-build.lock sh -c '
  pkill -f "debug/bundle/macos/[L]iOS Pi.app" 2>/dev/null; sleep 1
  scripts/window/launch.sh > /tmp/lios-launch.log 2>&1 &
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do grep -q "throwaway HOME" /tmp/lios-launch.log && break; sleep 1; done
  sleep 6
  node "scripts/window/'"$SCEN"'" "$(cat /tmp/.lios-window-home)" "$@"; code=$?
  pkill -f "debug/bundle/macos/[L]iOS Pi.app" 2>/dev/null
  exit $code
' sh "$@"
