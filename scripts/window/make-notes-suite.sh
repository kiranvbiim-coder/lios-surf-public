#!/bin/sh
# Builds a throwaway "Notes" Suite zip for window scenarios (test only; points at the fixture server in this checkout and at
# the finance checkout's python with the mcp package). Usage: [VERSION=0.1.0] [PAD_MB=0] [ID=notes] [NAME=Notes] [PROVIDES=notes.store] scripts/window/make-notes-suite.sh <out.zip> [undo|data]
# PAD_MB adds that many MB of random bytes so a download takes long enough to cancel or cut.
OUT=${1:?out.zip}; UNDO=${2:-none}
if [ "$UNDO" = data ]; then UNDO_JSON='{"restore":"data"}'; PERMS='"permissions":{"files":"module-data"},'; else UNDO_JSON="\"$UNDO\""; PERMS=""; fi
PROV=""; [ -n "$PROVIDES" ] && PROV="\"provides\":[\"$PROVIDES\"],"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PY="$HOME/Desktop/lios-finance/.venv/bin/python"
D=$(mktemp -d)
cat > "$D/module.json" <<JSON
{"schema":1,"id":"${ID:-notes}","name":"${NAME:-Notes}","version":"${VERSION:-0.1.0}","publisher":"Test",
 $PERMS $PROV
 "servers":[{"name":"s","command":"$PY","args":["$ROOT/crates/lios-testkit/fixtures/notes_server.py"]}],
 "tools":{"add_note":{"access":"write","reach":"local","confirm":"Add a note: {text}","undo":$UNDO_JSON},
          "list_notes":{"access":"read","reach":"local"}}}
JSON
[ "${PAD_MB:-0}" -gt 0 ] && dd if=/dev/urandom of="$D/padding.bin" bs=1048576 count="$PAD_MB" 2>/dev/null
( cd "$D" && rm -f "$OUT" && zip -q -r "$OUT" . )
rm -rf "$D"; echo "$OUT"
