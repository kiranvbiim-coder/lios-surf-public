#!/bin/bash
# Writes what every page of main holds and what each press on it does, from main's own code: tests/pages/presses-as-main.json. Usage: scripts/window/pages-as-main.sh [commit] [page,page: only these, the others stay in the file]. main's folder is only read.
set -e
cd "$(dirname "$0")/../.."
commit=${1:-installed-17.1}; from=$(mktemp -d); trap 'rm -rf "$from"' EXIT
git archive "$commit" src vendor engineering index.html vite.config.ts package.json tsconfig.json | tar -x -C "$from"
ln -s "$PWD/node_modules" "$from/node_modules"
bun scripts/window/same-presses.mjs --write "$from" tests/pages/presses-as-main.json ${2:+--only "$2"}
