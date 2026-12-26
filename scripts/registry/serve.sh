#!/bin/sh
# Serves a test registry folder on 127.0.0.1 with Range support. Usage: scripts/registry/serve.sh <folder> [--port N] [--cut-after BYTES]
exec node "$(dirname "$0")/serve.mjs" "$@"
