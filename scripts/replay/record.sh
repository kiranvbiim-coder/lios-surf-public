#!/bin/sh
# Records the seed logs in tests/replay/ from the real pinned engine and the scripted model (no real model, no network).
# Usage: sh scripts/replay/record.sh [id ...]      (no id: all of them)
# Each scenario is its own test process, because LIOS_RECORD_FRAMES names one file. The logs are masked by the host as they are written.
# tool-browser needs PUPPETEER_EXECUTABLE_PATH (a Chrome for Testing that is there already), else the engine would download one.
# Needs: the staged engine (.engine/), about 30 s per scenario after the first build. One lock is held for the build and every recording (scripts/lios-cargo).
cd "$(dirname "$0")/../.." || exit 2
[ "$LIOS_BUILD_LOCK" = held ] || exec sh scripts/lios-cargo sh scripts/replay/record.sh "$@"
# Worktrees share one target folder and their artifacts carry the same names, so another checkout's build can look newer than this one's sources and be reused; touching the engine's lib.rs makes cargo rebuild it from these sources.
touch crates/lios-engine/src/lib.rs crates/lios-testkit/src/lib.rs
cargo test -p lios-testkit --test record_scenarios --no-run || exit 1
ids=${*:-"streaming-reasoning bash-step edit-with-diff write-long block-order read-tools ask-form todo helper-run big-reply retry retry-failed retry-fallback compaction-manual extension-ui btw context-report user-mcp-tool skill-use ttsr-rule irc-from-helper advisor-catchup queue-update goal-set provider-errors provider-hangs-up compaction-auto compaction-auto-failed helper-tools helper-failed helper-stopped tool-eval tool-web-search tool-ast tool-wait tool-memory tool-browser tool-lsp tool-checkpoint tool-skill commands spend intent-and-stop extension-error picture-by-the-model settings-warning tool-debug tool-forges tool-memory-edit tool-context-notes tool-security-scan tool-web-page questions chat-facts sent-instead helper-told"}
failed=
for id in $ids; do
  fn=$(echo "$id" | tr '-' '_')
  echo "recording $id -> tests/replay/$id.jsonl"
  LIOS_RECORD_FRAMES="$PWD/tests/replay/$id.jsonl" cargo test -p lios-testkit --test record_scenarios "$fn" -- --exact --nocapture || failed="$failed $id"
done
[ -z "$failed" ] || { echo "not recorded:$failed" >&2; exit 1; }
