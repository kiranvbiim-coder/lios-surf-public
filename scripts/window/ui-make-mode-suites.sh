#!/bin/sh
# Test-only kit for ui-suite-mode.mjs and ui-slow-suite.mjs. Usage: ui-make-mode-suites.sh <out-dir>
# Writes: licensed.zip (a Notes Suite that needs a licence for product "notes-test"), grace.lic (ended yesterday: still working for a month), ended.lic (ended 40 days ago: past the month),
# valid.lic (valid for a year), slow.zip (a Notes Suite whose server takes SLOW_SECONDS, default 12, to start), broken.zip (a Suite whose
# server stops at once) and prints the line to pass as LIOS_DEV_TRUST_KEYS. The key is thrown away with the folder.
OUT=${1:?out-dir}; mkdir -p "$OUT"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SIGN="${CARGO_TARGET_DIR:-$ROOT/target}/debug/lios-sign"
PY="$HOME/Desktop/lios-finance/.venv/bin/python"
SRV="$ROOT/crates/lios-testkit/fixtures/notes_server.py"
( cd "$OUT" && rm -f devkey.key && "$SIGN" keygen devkey > keygen.txt )
PUB=$(sed -n 's/^Public key: //p' "$OUT/keygen.txt")
Y=$(date -v-1d +%Y-%m-%d); E=$(date -v-40d +%Y-%m-%d); F=$(date -v-1y +%Y-%m-%d); N=$(date -v+1y +%Y-%m-%d)
"$SIGN" licence --key "$OUT/devkey.key" --key-id devkey --product notes-test --licensee "Test Co" --from "$F" --until "$E" --out "$OUT/ended.lic" >/dev/null
"$SIGN" licence --key "$OUT/devkey.key" --key-id devkey --product notes-test --licensee "Test Co" --from "$F" --until "$Y" --out "$OUT/grace.lic" >/dev/null
"$SIGN" licence --key "$OUT/devkey.key" --key-id devkey --product notes-test --licensee "Test Co" --from "$F" --until "$N" --out "$OUT/valid.lic" >/dev/null
make() { # name command-json args-json extra
  D=$(mktemp -d)
  cat > "$D/module.json" <<JSON
{"schema":1,"id":"notes","name":"Notes","version":"0.1.0","publisher":"Test",$4
 "servers":[{"name":"s","command":"$2","args":$3}],
 "tools":{"add_note":{"access":"write","reach":"local","confirm":"Add a note: {text}","undo":"none"},
          "list_notes":{"access":"read","reach":"local"}}}
JSON
  ( cd "$D" && rm -f "$OUT/$1" && zip -q -r "$OUT/$1" module.json ); rm -rf "$D"
}
make licensed.zip "$PY" "[\"$SRV\"]" '"licence":{"kind":"licensed","product":"notes-test"},'
make slow.zip /bin/sh "[\"-c\",\"sleep ${SLOW_SECONDS:-12}; exec $PY $SRV\"]" ''
make broken.zip /bin/sh '["-c","exit 1"]' ''
echo "devkey=$PUB"
