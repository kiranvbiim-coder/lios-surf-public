#!/bin/sh
# Which tool does the model reach for first? Four finance questions x N fresh chats (default 10), counted as Finance / other / none.
# Dry run on the scripted model (free):   scripts/eval/tool-choice-real.sh --fixture
# Real model (spends tokens; ask first):  LIOS_EVAL_HOME=<copy of the app data folder with a saved sign-in> LIOS_EVAL_GO=1 scripts/eval/tool-choice-real.sh
# Variables: LIOS_EVAL_N, LIOS_EVAL_ONLY (0-3), LIOS_FINANCE_ZIP, LIOS_FINANCE_DEV (a lios-finance checkout: no zip needed), LIOS_EVAL_OUT.
# The harness is crates/lios-testkit/tests/tool_choice_eval.rs. It never reads a credential: the engine reads its own.
cd "$(dirname "$0")/../.." || exit 2
FREE=$(df -k /System/Volumes/Data 2>/dev/null | tail -1 | awk '{print int($4/1048576)}'); [ -n "$FREE" ] || FREE=$(df -k / | tail -1 | awk '{print int($4/1048576)}')
[ "$FREE" -ge 10 ] || { echo "Only $FREE GB free; at least 10 GB is needed."; exit 3; }
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
if [ "$1" = "--fixture" ]; then unset LIOS_EVAL_MODE; else
  [ -n "$LIOS_EVAL_HOME" ] && [ "$LIOS_EVAL_GO" = "1" ] || { echo "Real mode needs LIOS_EVAL_HOME and LIOS_EVAL_GO=1 (it spends model tokens). Nothing was started."; exit 4; }
  export LIOS_EVAL_MODE=real
fi
lockf /tmp/lios-build.lock cargo test -p lios-testkit --test tool_choice_eval -- --ignored --nocapture
code=$?
rm -rf "$CARGO_TARGET_DIR/debug/incremental"
exit $code
