#!/bin/sh
# UI-test Notes Suite that asks for a key (test only): the server says its key out loud in an error, so a scenario can prove the key never
# reaches the screen, the chat, the audit line or a file. Usage: ui-make-keyed-suite.sh <out.zip>
OUT=${1:?out.zip}
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PY="$HOME/Desktop/lios-finance/.venv/bin/python"
D=$(mktemp -d)
cat > "$D/module.json" <<JSON
{"schema":1,"id":"notes","name":"Notes","version":"0.1.0","publisher":"Test",
 "secrets":[{"id":"NOTES_API_KEY","label":"Notes service key","help":"Copy it from your Notes account under Developer settings."}],
 "servers":[{"name":"s","command":"$PY","args":["$ROOT/crates/lios-testkit/fixtures/keyed_notes_server.py"]}],
 "tools":{"check_key":{"access":"read","reach":"network","doing":"Checking your Notes key…","done":"Checked your Notes key","examples":["Check my notes key"]}}}
JSON
( cd "$D" && zip -q -r "$OUT" module.json )
rm -rf "$D"; echo "$OUT"
