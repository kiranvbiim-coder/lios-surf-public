#!/bin/sh
# UI-test Notes Suite that brings a page beside the chat (row 5.1; test only). Same server and tools as make-notes-suite.sh
# (list_notes reads, add_note changes and asks first), plus screens[0].panel = panel/index.html, a page that lists the notes through
# the host's call('list_notes') and has an "Add a note" button for call('add_note'), and proves from inside that it is sealed in.
# PROBE_URL (default http://127.0.0.1:9/) is an address the page tries to reach; a scenario points it at a counting server and
# checks nothing arrived. Usage: [PROBE_URL=http://127.0.0.1:PORT/x] scripts/window/ui-make-panel-suite.sh <out.zip>
OUT=${1:?out.zip}
PROBE=${PROBE_URL:-http://127.0.0.1:9/x}
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PY="$HOME/Desktop/lios-finance/.venv/bin/python"
FIX="$ROOT/crates/lios-testkit/fixtures"
D=$(mktemp -d)
mkdir -p "$D/panel"
cp "$FIX/notes_panel/index.html" "$FIX/notes_panel/panel.css" "$D/panel/"
sed "s|PROBE_URL|$PROBE|g" "$FIX/notes_panel/panel.js" > "$D/panel/panel.js"
cat > "$D/module.json" <<JSON
{"schema":1,"id":"notes","name":"Notes","version":"0.1.0","publisher":"Test",
 "permissions":{"files":"module-data"},
 "servers":[{"name":"s","command":"$PY","args":["$FIX/notes_server.py"]}],
 "tools":{"add_note":{"access":"write","reach":"local","confirm":"Add a note: {text}","undo":"none"},
          "list_notes":{"access":"read","reach":"local"}},
 "screens":[{"id":"notes","title":"Notes","panel":{"entry":"panel/index.html"},"actions":[
   {"id":"show","title":"Show the notes","tool":"list_notes"},
   {"id":"add","title":"Add a note","tool":"add_note"}]}]}
JSON
( cd "$D" && rm -f "$OUT" && zip -q -r "$OUT" . )
rm -rf "$D"; echo "$OUT"
