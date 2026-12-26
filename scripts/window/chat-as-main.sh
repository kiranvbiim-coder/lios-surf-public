#!/bin/bash
# Writes what the chat of main shows and does, drawn and pressed in main's own code: tests/chat/as-main.json (the recorded streams) and tests/chat/presses-as-main.json (every press).
# Usage: scripts/window/chat-as-main.sh [commit]. It works in a copy; main's folder is only read.
set -e
cd "$(dirname "$0")/../.."
commit=$(git rev-parse --short "${1:-installed-17.1}"); from=$(mktemp -d)
trap 'rm -f tests/chat/write.tmp.ts; rm -rf "$from"' EXIT
git archive "$commit" src vendor engineering index.html vite.config.ts package.json tsconfig.json | tar -x -C "$from"
ln -s "$PWD/node_modules" "$from/node_modules"
echo 'import { writeFileSync } from "node:fs"; import { everything } from "./facts"; writeFileSync("tests/chat/as-main.json", `${JSON.stringify(everything(), null, 1)}\n`);' > tests/chat/write.tmp.ts
node_modules/.bin/esbuild tests/chat/write.tmp.ts --bundle --platform=node --format=cjs --jsx=automatic --alias:@chat="$from/src" --loader:.css=empty --log-level=error --outfile="$from/write.cjs"
node "$from/write.cjs"
bun scripts/window/chat-presses.mjs --write "$from" tests/chat/presses-as-main.json
echo "both from $commit"
