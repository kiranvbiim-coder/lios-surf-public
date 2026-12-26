#!/bin/sh
# One-line launcher for the installed-app real-model run, from any folder:
#   sh ~/Desktop/lios-surf/scripts/installed/run-j1.sh [--no-login]
# Uses a throwaway home folder (never your real data), asks you to sign in once, then drives the window by itself: keep hands off.
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP="$ROOT/target/release/bundle/macos/LiOS-Surf.app"
ZIP="$HOME/Desktop/lios-finance/dist/lios-finance-0.1.0-darwin-arm64.zip"
[ -d "$APP" ] || { echo "The release app is not built: $APP"; exit 2; }
[ -f "$ZIP" ] || { echo "The finance package is missing: $ZIP"; exit 2; }
FREE=$(df -k / | tail -1 | awk '{print int($4/1048576)}'); [ "$FREE" -ge 6 ] || { echo "Only $FREE GB free; at least 6 GB is needed."; exit 3; }
sh "$ROOT/scripts/window/make-notes-suite.sh" /tmp/notes-j1.zip data >/dev/null 2>&1 || { echo "could not make the test notes Suite"; exit 2; }
OUT="$ROOT/docs/design/installed-run-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"; export AX_TRACE="$OUT/driver-trace.txt" # every press the driver made, with its time (beside host.log's "chat start" lines)
cd "$ROOT" && exec node scripts/installed/j1.mjs "$APP" "$ZIP" /tmp/notes-j1.zip "$OUT" "$@"
