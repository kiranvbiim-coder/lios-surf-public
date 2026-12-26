#!/bin/sh
# FIX 17-33 / build row 17-10: the same data with 17, then 16.1, then 17. usage: run.sh <17's stored_forms test program> <16.1's> [folder for the result]
# Both programs are built with: sh scripts/lios-cargo cargo test -p lios-testkit --test stored_forms --no-run
# No network but this machine itself; the data is a copy of the test home with invented sign-ins; nothing opens a window.
set -e
here=$(cd "$(dirname "$0")" && pwd); # Not under /tmp: that is a link on a Mac, and the engine takes a chat whose folder is written the other way for one of another folder and refuses it.
# Not under the home folder either: the test has a home of its own, so the look into a folder's parents would read all of ~/.omp/plugins (20 s each time).
out=${3:-$(mktemp -d /Users/Shared/lios-forms-XXXXXX)}; mkdir -p "$out"; out=$(cd "$out" && pwd -P); home="$out/home"
python3 "$here/prepare.py" "$HOME/.lios-pi-test-home" "$home"
data="$home/Library/Application Support/com.examplecompany.lios-surf"
keep() { cp -Rc "$data" "$out/files-$1"; }
pass() { echo "== $1"; LIOS_FORMS_DATA="$data" LIOS_FORMS_OUT="$out/seen-$1.json" LIOS_FORMS_STEP="$1" RUST_TEST_THREADS=1 sandbox-exec -p '(version 1)(allow default)(deny network*)(allow network* (local ip "localhost:*"))(allow network* (remote ip "localhost:*"))(allow network* (remote unix-socket))(allow network* (local unix-socket))' "$2" --ignored --nocapture > "$out/log-$1.txt" 2>&1 || { tail -40 "$out/log-$1.txt"; echo "FAIL  $1 did not end well"; exit 1; }; grep -E "closed:|noted|test result" "$out/log-$1.txt"; keep "$1"; }
keep 0; pass 1-17 "$1"; pass 2-161 "$2"; pass 3-17 "$1"
python3 "$here/compare.py" "$out" | tee "$out/result.txt"; echo "all of it: $out"; grep -q "^FAIL" "$out/result.txt" && exit 1 || exit 0
