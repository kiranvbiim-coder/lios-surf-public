#!/bin/sh
# Run this whenever the pinned engine version changes (rulebook R11). It re-proves everything that depends on engine behaviour
# we do not control: Suites wait until ready (module_hold), the card/seatbelts/pause path, edge cases, approvals.
# CI fails (scripts/ci/evidence-gates.mjs pin) until this has passed for the current pin: on success it stamps the pin.
# Usage: LIOS_FINANCE_DIR=~/Desktop/lios-finance ENGINE_SOURCE=<checkout of the engine at the new tag> scripts/on-pin-change.sh
cd "$(dirname "$0")/.." || exit 2
: "${LIOS_FINANCE_DIR:?set LIOS_FINANCE_DIR}"
: "${ENGINE_SOURCE:?set ENGINE_SOURCE to a checkout of the engine at the pinned tag}"
# The window draws steps with the engine's own views: copy them again from the new tag, then look at what changed in the pictures before blessing anything.
node scripts/vendor-tool-view.mjs copy "$ENGINE_SOURCE" && node scripts/vendor-session-tree.mjs build "$ENGINE_SOURCE" && node scripts/vendor-form.mjs build "$ENGINE_SOURCE" && node scripts/verify-vendor.mjs || exit $?
# The window's cases of everything copied or built from the engine: a name our shims do not give fails only when it is drawn.
mkdir -p .ui-test && for name in sessionTree form toolViews; do
  npx esbuild "src/$name.test.tsx" --bundle --loader:.jpg=empty --loader:.css=empty --external:./fonts/data --platform=node --format=cjs --jsx=automatic --outfile=".ui-test/$name.cjs" --log-level=error || exit $?
done
node --test .ui-test/sessionTree.cjs .ui-test/form.cjs .ui-test/toolViews.cjs || exit $?
# lios-gateway is a prebuilt program the tests run: build them first, so no test runs against a stale binary.
lockf -k /tmp/lios-build.lock env CARGO_BUILD_JOBS=2 cargo build -q -p lios-gateway || exit $?
lockf -k /tmp/lios-build.lock env CARGO_BUILD_JOBS=2 cargo test -q -p lios-testkit \
  --test module_hold --test governance --test governance_edges --test approvals --test engine_parity --test real_engine \
  --test tool_policy --test tool_allowlist --test canary --test file_tools --test ask_form \
  --test usage_cap --test replay_logs --test helpers --test plan_panel --test plan_probe || exit $?
exec node scripts/ci/evidence-gates.mjs stamp
