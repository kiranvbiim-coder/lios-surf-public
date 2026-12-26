#!/bin/sh
# One-click sign-in against a stand-in for the ChatGPT service (see fake-oauth.mjs): starts the stand-in, then runs the app
# (so the REAL engine's web traffic goes there) and scripts/window/ui-signin-flow.mjs under the shared lock.
# usage: THEME=light SHOTS=docs/design scripts/window/ui-signin-flow.sh        (macOS, bridge build required)
cd "$(dirname "$0")/../.." || exit 2
ROOT=$(pwd)
WORK=$(mktemp -d /tmp/lios-fakeoauth.XXXXXX)
node scripts/window/fake-oauth.mjs "$WORK" > "$WORK/out.txt" 2> "$WORK/err.txt" &
FAKE=$!
trap 'kill $FAKE 2>/dev/null; [ -n "$KEEP_FAKE" ] || rm -rf "$WORK"; [ -z "$KEEP_FAKE" ] || echo "stand-in folder kept: $WORK"' EXIT
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do grep -q READY "$WORK/out.txt" 2>/dev/null && break; sleep 0.5; done
PORT=$(sed -n 's/^READY //p' "$WORK/out.txt")
[ -n "$PORT" ] || { echo "the stand-in did not start"; cat "$WORK/err.txt"; exit 2; }
# The engine inherits the app's environment, so the app is started with the proxy and the stand-in's authority.
HTTPS_PROXY="http://127.0.0.1:$PORT" NODE_EXTRA_CA_CERTS="$WORK/ca.pem" FAKE_OAUTH_DIR="$WORK" scripts/window/run-locked.sh ui-signin-flow.mjs
