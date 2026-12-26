#!/usr/bin/env bash
# Regenerates the committed snapshot of the Company tools that LiOS-Surf maps (crates/lios-company/tests/fixtures/company-catalogue-<date>.json).
#
# It reads a LiOS Company checkout's SOURCE as text. It does not run Company, needs no node_modules, no network and no secrets:
#   - the tool ids Pi may ever be offered come from `app/src/shared/piConnection.ts` (the area read list, the plain-change list, the
#     approval-needed list and the admin-gated list);
#   - each tool's access class comes from its definition in `app/src/{company,server}/**/*.ts`: `sideEffect`, `permissionClass` and
#     `access` (written out, or implied by the `...READ` / `...WRITE` / `...APPROVED` spreads and the `readTool` / `writeTool` /
#     `confirmTool` helpers, with `outside: true` meaning it acts outside Company).
# A tool whose class cannot be worked out is written with "access": "unknown", and the drift test then fails on purpose (except the
# admin-gated aliases `agent.delegate` and `sandbox.exec`, which have no definition of their own: the test only needs them to be off the default list).
#
# Usage:   scripts/refresh-company-catalogue.sh [<company app/src folder>] [<output file>]
# Default: the LiOS-Surf connection worktree, ~/Desktop/lios-company-pi-conn/app/src, and a file named for today.
# After running: `lockf -k /tmp/lios-build.lock cargo test -p lios-company --test drift`, read the diff of the fixture, and delete the
# older snapshot only when the new one is the one the test should hold Pi to. The older snapshots stay until then, because the test
# also proves that Pi still works with the previous Company.
set -euo pipefail
SRC="${1:-$HOME/Desktop/lios-company-pi-conn/app/src}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${2:-$HERE/crates/lios-company/tests/fixtures/company-catalogue-$(date +%F).json}"
[ -f "$SRC/shared/piConnection.ts" ] || { echo "No Company source at $SRC (expected shared/piConnection.ts)" >&2; exit 1; }
mkdir -p "$(dirname "$OUT")"
COMMIT="$(git -C "$SRC" rev-parse HEAD 2>/dev/null || echo unknown)"
BRANCH="$(git -C "$SRC" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
python3 - "$SRC" "$OUT" "$COMMIT" "$BRANCH" <<'PY'
import json, pathlib, re, sys

src, out, commit, branch = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
shared = (src / "shared/piConnection.ts").read_text()


def ids_of(name):
    block = re.search(r"export const %s[^=]*=\s*\[(.*?)\];" % name, shared, re.S)
    if not block:
        sys.exit("cannot find %s in piConnection.ts" % name)
    return re.findall(r'"([a-z_.]+)"', block.group(1))


gated = re.search(r"PI_ADMIN_GATED_TOOLS[^=]*=\s*\{(.*?)\};", shared, re.S)
groups = {
    "read": ids_of("PI_AREA_READ_TOOL_IDS"),
    "change": ids_of("PI_WRITE_TOOL_IDS"),
    "change_needs_approval": ids_of("PI_CONFIRM_TOOL_IDS"),
    "admin_gated": re.findall(r'"([a-z_.]+)":\s*"pi_', gated.group(1)) if gated else [],
}

files = [p for root in ("company", "server") for p in (src / root).rglob("*.ts") if ".test." not in p.name]
texts = {p: p.read_text().splitlines() for p in files}


def definition(tool):
    needle = 'id: "%s"' % tool
    for path, lines in texts.items():
        for n, line in enumerate(lines):
            if needle in line:
                start = max(0, n - 3)
                end = n + 1
                while end < min(len(lines), n + 60) and 'id: "' not in lines[end] and not lines[end].startswith(("export ", "];")):
                    end += 1
                # attributes may sit on the lines just before the id (the spread line) or after it
                return "\n".join(lines[start:end]), lines[n]
    return None, None


def classify(tool):
    text, idline = definition(tool)
    if text is None:
        return {"access": "unknown", "sideEffect": "unknown", "approval": "unknown"}
    side = re.search(r'sideEffect:\s*"(none|internal_write|external)"', text)
    klass = re.search(r'permissionClass:\s*"(\w+)"', text)
    access = re.search(r'access:\s*"(read|write)"', text)
    side = side.group(1) if side else None
    klass = klass.group(1) if klass else None
    access = access.group(1) if access else None
    if "readTool(" in idline:
        side, access, klass = "none", "read", "safe_auto"
    elif "writeTool(" in idline:
        side, access, klass = "internal_write", "write", "safe_auto"
    elif "confirmTool(" in idline:
        side = "external" if re.search(r"outside:\s*true", text) else "internal_write"
        access, klass = "write", "user_confirm"
    elif "...READ," in text:
        side, access, klass = "none", "read", klass or "safe_auto"
    elif "...APPROVED," in text:
        side, access, klass = "internal_write", "write", "user_confirm"
    elif "...WRITE," in text:
        side, access, klass = side or "internal_write", "write", klass or "safe_auto"
    if klass is None and "OBJECT_TOOL_COMMON" in text:
        klass = "safe_auto"  # what the common object-tool block gives a tool that names none
    if side is None and access is None and klass == "safe_auto" and "externalSideEffects: false" in text:
        side, access = "none", "read"  # a safe, deterministic Project-intelligence lookup (server/p7ResearchTools.ts)
    if access is None and side is not None:
        access = "read" if side == "none" else "write"
    return {
        "access": access or "unknown",
        "sideEffect": side or "unknown",
        "approval": "required" if klass == "user_confirm" else ("none" if klass else "unknown"),
    }


tools = []
for group, ids in groups.items():
    for tool in ids:
        tools.append({"id": tool, "name": re.sub(r"[^A-Za-z0-9_-]", "_", tool), "group": group, **classify(tool)})

snapshot = {
    "provenance": "Derived statically from LiOS Company source (no Company was run, no secrets) by scripts/refresh-company-catalogue.sh; branch %s, commit %s." % (branch, commit),
    "tools": tools,
}
pathlib.Path(out).write_text(json.dumps(snapshot, indent=2) + "\n")
print("wrote %d tools to %s" % (len(tools), out))
PY
