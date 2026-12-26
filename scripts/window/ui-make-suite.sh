#!/bin/sh
# UI-test Notes Suite zip (2nd arg "data": undo restores its data): like make-notes-suite.sh, plus the Suite's own words (doing/done/examples) so the window can show
# present/past step rows and suggestion cards. Test only. Usage: ui-make-suite.sh <out.zip>
OUT=${1:?out.zip}; MODE=${2:-none}
if [ "$MODE" = data ]; then UNDO='{"restore":"data"}'; PERMS='"permissions":{"files":"module-data"},'; else UNDO='"none"'; PERMS=""; fi
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PY="$HOME/Desktop/lios-finance/.venv/bin/python"
D=$(mktemp -d)
cat > "$D/module.json" <<JSON
{"schema":1,"id":"notes","name":"Notes","version":"0.1.0","publisher":"Test",
 $PERMS
 "servers":[{"name":"s","command":"$PY","args":["$ROOT/crates/lios-testkit/fixtures/notes_server.py"]}],
 "tools":{"add_note":{"access":"write","reach":"local","confirm":"Add a note: {text}","undo":$UNDO,"doing":"Adding a note…","examples":["Add a note: buy milk","Add a note: call Priya on Monday"]},
          "list_notes":{"access":"read","reach":"local","doing":"Looking through your notes…","done":"Looked through your notes","examples":["Show me my notes"]}}}
JSON
( cd "$D" && zip -q -r "$OUT" module.json )
rm -rf "$D"; echo "$OUT"
