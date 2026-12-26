#!/bin/sh
# Tests the release gate itself: a clean binary and window pass; a binary with a terminal command, or a window with the terminal library, fail.
here=$(cd "$(dirname "$0")" && pwd); t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
mkdir "$t/clean" "$t/dirty"
printf 'nothing to see here' > "$t/clean.bin"; printf 'x terminal_open y' > "$t/term.bin"; printf 'x open_in_terminal y' > "$t/term2.bin"
printf 'plain window' > "$t/clean/a.js"; printf 'new Terminal from @xterm/xterm' > "$t/dirty/a.js"
for d in clean dirty; do printf '<script type="module" src="/a.js"></script>' > "$t/$d/index.html"; printf 'Runs on this computer, in the project folder, as you; engine commands. Parameters go in as JSON' > "$t/$d/later.js"; done
fail=0
check() { want="$1"; shift; out=$("$@" 2>&1); got=$?; [ "$got" = "$want" ] && echo "PASS ($want): $*" || { echo "FAIL (wanted $want, got $got): $*"; echo "$out"; fail=1; }; }
check 0 env LIOS_DIST_DIR="$t/clean" "$here/check-release-clean.sh" "$t/clean.bin"
check 1 env LIOS_DIST_DIR="$t/clean" "$here/check-release-clean.sh" "$t/term.bin"
check 1 env LIOS_DIST_DIR="$t/clean" "$here/check-release-clean.sh" "$t/term2.bin"
check 1 env LIOS_DIST_DIR="$t/dirty" "$here/check-release-clean.sh" "$t/clean.bin"
exit $fail
