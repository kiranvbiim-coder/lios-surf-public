#!/bin/sh
# The start of a chat, this version against 16.1, on the same folders: not slower by more than 0.3 s (row 17-11).
# usage: speed.sh <17's start_time test program> <16.1's>
# Both are built with: sh scripts/lios-cargo cargo test -p lios-testkit --test start_time --no-run
# The folders: a large plugins folder (30,000 files, 600 MB) in a folder ABOVE the project; once with the home elsewhere (it is then an ordinary
# folder above the project), once with that folder AS the home (the person's own plugins); and once with no such folder.
set -e
top=$(mktemp -d /tmp/lios-speed-XXXXXX); top=$(cd "$top" && pwd -P); trap 'rm -rf "$top"' EXIT
python3 - "$top" <<'PY'
import os, subprocess, sys
top = sys.argv[1]
for name in ("large", "none"):
    os.makedirs(f"{top}/{name}/a/b/project"); os.makedirs(f"{top}/{name}/elsewhere")
    open(f"{top}/{name}/a/b/project/a.txt", "w").write("x")
plugins = f"{top}/large/.omp/plugins"; os.makedirs(plugins)
open(f"{plugins}/package.json", "w").write('{"dependencies":{"x":"1"}}')
for d in range(300):
    folder = f"{plugins}/node_modules/p{d}"; os.makedirs(folder)
    for f in range(100):
        open(f"{folder}/f{f}.js", "w").write("export const x = 1;\n")
# Large files that cost no space (clones) and are still read in full by whoever reads them.
one = f"{plugins}/big0"
with open(one, "wb") as out: out.write(os.urandom(1 << 20) * 30)
for n in range(1, 20): subprocess.run(["cp", "-c", one, f"{plugins}/big{n}"], check=True)
PY
median() { LIOS_SPEED_HOME="$2" LIOS_SPEED_PROJECT="$3" "$1" --ignored --nocapture 2>&1 | tee "$top/last.txt" | awk '/start_ms /{print $NF}' | grep . || { tail -20 "$top/last.txt" >&2; return 1; }; }
line() {
    new=$(median "$1" "$4" "$5"); old=$(median "$2" "$4" "$5")
    if [ $((new - old)) -le 300 ]; then echo "ok   start of a chat, $3: $new ms, 16.1 $old ms"; else echo "WRONG start of a chat, $3: $new ms, 16.1 $old ms"; bad=1; fi
}
bad=0
line "$1" "$2" "no large folder" "$top/none/elsewhere" "$top/none/a/b/project"
line "$1" "$2" "large plugins folder above the project" "$top/large/elsewhere" "$top/large/a/b/project"
line "$1" "$2" "large plugins folder in the home" "$top/large" "$top/large/a/b/project"
exit $bad
