#!/bin/sh
# Fails if source files exist that git does not know about (a commit made now would not build from a clean checkout),
# or tracked files are modified. Run before any release commit/build. Usage: scripts/check-clean-tree.sh [--allow-modified]
cd "$(dirname "$0")/.." || exit 2
untracked=$(git ls-files --others --exclude-standard -- crates src src-tauri scripts templates docs/module-manifest.schema.json package.json Cargo.toml Cargo.lock)
[ -n "$untracked" ] && { echo "UNTRACKED source files (commit or ignore them):"; echo "$untracked" | head -20; fail=1; }
if [ "$1" != "--allow-modified" ]; then
  modified=$(git diff --name-only; git diff --cached --name-only)
  [ -n "$modified" ] && { echo "MODIFIED tracked files not committed:"; echo "$modified" | sort -u | head -20; fail=1; }
fi
[ -z "$fail" ] && { echo "OK: the working tree equals HEAD"; exit 0; }
exit 1
