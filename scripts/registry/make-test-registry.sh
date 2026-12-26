#!/bin/sh
# Builds a TEST registry folder: a throwaway DEV key, the finance zip and the notes test Suite zip, and a signed index.json.
# Prints the folder, the trust file (for LIOS_REGISTRY_TRUST) and how to serve it. Test only: the key is not a publisher key.
# Usage: scripts/registry/make-test-registry.sh [out-folder] [--base-url http://127.0.0.1:8765/]
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT=${1:-$(mktemp -d /tmp/lios-registry.XXXXXX)}; shift 2>/dev/null
BASE=http://127.0.0.1:8765/
[ "$1" = "--base-url" ] && BASE=$2
FIN="$HOME/Desktop/lios-finance/dist/lios-finance-0.1.0-darwin-arm64.zip"
[ -f "$FIN" ] || { echo "no finance zip at $FIN"; exit 2; }
mkdir -p "$OUT" || exit 2
cd "$ROOT" || exit 2
cargo build -q -p lios-sign || exit 2
SIGN="$ROOT/target/debug/lios-sign"
K=$(mktemp -d); ( cd "$K" && "$SIGN" keygen registry-dev > keygen.out ) || exit 2
PUB=$(sed -n 's/^Public key: //p' "$K/keygen.out")
cp "$FIN" "$OUT/"
sh "$ROOT/scripts/window/make-notes-suite.sh" "$OUT/notes-0.1.0-darwin-arm64.zip" > /dev/null
"$SIGN" index --key "$K/registry-dev.key" --out "$OUT/index.json" --base-url "$BASE" "$OUT/lios-finance-0.1.0-darwin-arm64.zip" "$OUT/notes-0.1.0-darwin-arm64.zip" || exit 2
echo "registry-dev=$PUB" > "$OUT/trust.txt"
rm -rf "$K"
echo "folder: $OUT"; echo "trust:  $OUT/trust.txt"
echo "serve:  scripts/registry/serve.sh $OUT"
echo "app env: LIOS_REGISTRY_URL=${BASE} LIOS_REGISTRY_TRUST=$OUT/trust.txt"
