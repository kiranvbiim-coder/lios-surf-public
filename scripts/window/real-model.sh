#!/bin/sh
# One real-model run of scenario J1 (plan 2.2, C.17). Needs an endpoint in THIS shell's environment (never on a command line):
#   LIOS_MODEL_URL=https://.../v1  LIOS_MODEL_ID=<model>  LIOS_MODEL_KEY=<key>   (or LIOS_MODEL_KEY_FILE=<file holding the key>)
#   or   LIOS_MODEL_LOCAL=ollama [LIOS_MODEL_ID=qwen2.5:7b-instruct]
# `--fixture` runs the same flow on the built-in demo model (a dry run that proves the harness; it costs nothing).
#   `--signin`: no key anywhere; the app window opens and YOU sign in to your provider (the script waits up to 15 minutes).
# Usage: scripts/window/real-model.sh [--fixture|--signin] [<finance zip>]
cd "$(dirname "$0")/../.." || exit 2
FIX=""; [ "$1" = "--fixture" ] && { FIX="--fixture"; shift; }
[ "$1" = "--signin" ] && { FIX="--signin"; shift; }
ZIP="${1:-$HOME/Desktop/lios-finance/dist/lios-finance-0.1.0-darwin-arm64.zip}"
FREE=$(df -k /System/Volumes/Data 2>/dev/null | tail -1 | awk '{print int($4/1048576)}'); [ -n "$FREE" ] || FREE=$(df -k / | tail -1 | awk '{print int($4/1048576)}')
[ "$FREE" -ge 10 ] || { echo "Only $FREE GB free on this Mac; at least 10 GB is needed. Run scripts/clean-disk.sh --go, then try again."; exit 3; }
[ -f "$ZIP" ] || { echo "The finance Suite zip is not there: $ZIP"; exit 4; }
if [ "$FIX" = "" ]; then
  node -e 'import("./scripts/window/real-setup.mjs").then(m=>process.exit(m.endpointFromEnv()?0:1))' || {
    echo "No AI model is set up for this run, so nothing was started."
    echo "Give it one: either run an Ollama model on this Mac (LIOS_MODEL_LOCAL=ollama), or set LIOS_MODEL_URL, LIOS_MODEL_ID and LIOS_MODEL_KEY."
    echo "Details: docs/REAL-MODEL-RUN.md"; exit 5; }
fi
OUT="docs/design/real-run-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$OUT"
scripts/window/run-locked.sh real-model.mjs "$ZIP" "$OUT" $FIX
code=$?
# Belt and braces: every saved text file is passed through the redaction rules once more.
for f in "$OUT"/*.txt "$OUT"/*.md; do [ -f "$f" ] && node -e 'const fs=require("fs");import("./scripts/window/real-setup.mjs").then(m=>{const f=process.argv[1];fs.writeFileSync(f,m.redact(fs.readFileSync(f,"utf8"),[process.env.LIOS_MODEL_KEY]))})' "$f"; done
echo "Saved in $OUT (summary.md is the part to commit; raw/ stays on this Mac)."
exit $code
