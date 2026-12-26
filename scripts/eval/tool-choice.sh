#!/bin/sh
# Runs the 10-request finance eval on a real model (or `--fixture` for a harness dry run). Same environment variables as scripts/window/real-model.sh.
cd "$(dirname "$0")/../.." || exit 2
FIX=""; [ "$1" = "--fixture" ] && { FIX="--fixture"; shift; }
ZIP="${1:-$HOME/Desktop/lios-finance/dist/lios-finance-0.1.0-darwin-arm64.zip}"
FREE=$(df -k /System/Volumes/Data 2>/dev/null | tail -1 | awk '{print int($4/1048576)}'); [ -n "$FREE" ] || FREE=$(df -k / | tail -1 | awk '{print int($4/1048576)}')
[ "$FREE" -ge 10 ] || { echo "Only $FREE GB free; at least 10 GB is needed."; exit 3; }
[ -f "$ZIP" ] || { echo "The finance Suite zip is not there: $ZIP"; exit 4; }
if [ -z "$FIX" ]; then node -e 'import("./scripts/window/real-setup.mjs").then(m=>process.exit(m.endpointFromEnv()?0:1))' || { echo "No AI model is set up for this run, so nothing was started. See docs/REAL-MODEL-RUN.md"; exit 5; }; fi
OUT="docs/design/real-run-$(date +%Y%m%d-%H%M%S)-eval"; mkdir -p "$OUT"
scripts/window/run-locked.sh ../eval/tool-choice.mjs "$ZIP" "$OUT" $FIX; code=$?
for f in "$OUT"/*.txt "$OUT"/*.md; do [ -f "$f" ] && node -e 'const fs=require("fs");import("./scripts/window/real-setup.mjs").then(m=>{const f=process.argv[1];fs.writeFileSync(f,m.redact(fs.readFileSync(f,"utf8"),[process.env.LIOS_MODEL_KEY]))})' "$f"; done
echo "Saved in $OUT (eval-summary.md is the part to commit)."; exit $code
