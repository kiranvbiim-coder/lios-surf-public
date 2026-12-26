#!/bin/sh
# Builds a small TEST registry (the Notes Suite, versions 0.1.0 and 0.2.0, each padded so a download takes a moment) plus
# signed index variants that a window scenario swaps in as index.json. Test only: the key is thrown away, never served.
#   index.json                 serial 1000, Notes 0.1.0
#   variants/v2.json           serial 1100, Notes 0.2.0                      (an update)
#   variants/lower-version.json serial 1200, Notes 0.1.0                      (a deliberate older version)
#   variants/older-serial.json serial  900, Notes 0.1.0                      (a replayed old list)
#   variants/expired.json      serial 2000, issued 2020, valid 30 days       (a list past its end date)
#   trust.txt                  the public key, for LIOS_REGISTRY_TRUST
# Usage: scripts/registry/make-notes-registry.sh <out-folder> [--base-url http://127.0.0.1:8765/] [--pad-mb 3]
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT=${1:?out folder}; shift
BASE=http://127.0.0.1:8765/; PAD=3
while [ $# -gt 0 ]; do case "$1" in --base-url) BASE=$2; shift 2;; --pad-mb) PAD=$2; shift 2;; *) echo "unknown option $1"; exit 2;; esac; done
mkdir -p "$OUT/variants" || exit 2
cd "$ROOT" || exit 2
[ -x target/debug/lios-sign ] || cargo build -q -p lios-sign || exit 2
SIGN="$ROOT/target/debug/lios-sign"
K=$(mktemp -d); ( cd "$K" && "$SIGN" keygen registry-dev > keygen.out ) || exit 2
PUB=$(sed -n 's/^Public key: //p' "$K/keygen.out")
for V in 0.1.0 0.2.0; do VERSION=$V PAD_MB=$PAD sh "$ROOT/scripts/window/make-notes-suite.sh" "$OUT/notes-$V-darwin-arm64.zip" data > /dev/null || exit 2; done
idx() { "$SIGN" index --key "$K/registry-dev.key" --base-url "$BASE" "$@" > /dev/null || exit 2; }
idx --out "$OUT/index.json" --serial 1000 "$OUT/notes-0.1.0-darwin-arm64.zip"
idx --out "$OUT/variants/v2.json" --serial 1100 "$OUT/notes-0.2.0-darwin-arm64.zip"
idx --out "$OUT/variants/lower-version.json" --serial 1200 "$OUT/notes-0.1.0-darwin-arm64.zip"
idx --out "$OUT/variants/older-serial.json" --serial 900 "$OUT/notes-0.1.0-darwin-arm64.zip"
idx --out "$OUT/variants/expired.json" --serial 2000 --issued-at 2020-01-01T00:00:00Z --valid-days 30 "$OUT/notes-0.1.0-darwin-arm64.zip"
echo "registry-dev=$PUB" > "$OUT/trust.txt"
rm -rf "$K"
echo "folder: $OUT"
