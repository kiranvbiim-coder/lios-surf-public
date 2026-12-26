#!/usr/bin/env python3
"""Compares what the passes of scripts/forms/run.sh saw, and the files themselves. Every line is PASS or FAIL; ends with 1 if anything was lost."""
import glob, json, os, sys
root, bad = sys.argv[1], 0
def say(ok, what, detail=""):
    global bad; bad += not ok; print(("PASS  " if ok else "FAIL  ") + what + ("" if ok else "  :: " + str(detail)[:600]))
passes = [json.load(open(p)) for p in sorted(glob.glob(f"{root}/seen-*.json"))]
for a, b in zip(passes, passes[1:]):
    pair = f"{a['step']} -> {b['step']}"; then = {c["id"]: c for c in b["chats"]}
    gone = [c["title"] for c in a["chats"] if c["id"] not in then]; say(not gone, f"{pair}: every chat is still listed ({len(a['chats'])}, then {len(b['chats'])})", gone)
    named = [(c["title"], then[c["id"]]["title"]) for c in a["chats"] if c["id"] in then and c["title"] != then[c["id"]]["title"] and not c["title"].startswith("forms ")]; say(not named, f"{pair}: every chat has its name", named)
    lost = [c["title"] for c in a["chats"] if c["id"] in then and "entries" in c and then[c["id"]].get("entries", [])[:len(c["entries"])] != c["entries"]]; say(not lost, f"{pair}: every line of every chat reads the same", lost)
    say(set(a["pins"]) <= set(b["pins"]), f"{pair}: pinned chats", (a["pins"], b["pins"]))
    before = {u["id"] for u in a["undo"] if u["can"]}; after = {u["id"] for u in b["undo"] if u["can"]}; say(before <= after, f"{pair}: undo copies ({len(before)}, then {len(after)})", before - after)
    say(a["settings"] == b["settings"], f"{pair}: settings", {k: (a["settings"].get(k), b["settings"].get(k)) for k in {*a["settings"], *b["settings"]} if a["settings"].get(k) != b["settings"].get(k)})
    say(a["model"] == b["model"], f"{pair}: the remembered model", (a["model"], b["model"]))
for p in passes:
    failed = [(o["id"], o["failed"]) for o in p["opened"] if "failed" in o]; say(not failed, f"{p['step']}: the real engine opens every chat ({len(p['opened'])})", failed)
    new = [o["id"] for o in p["opened"] if o.get("resumed") is False]; say(not new, f"{p['step']}: every chat is carried on, not begun anew", new)
    say(not [c for c in p["chats"] if "unreadable" in c], f"{p['step']}: every file is readable", [c for c in p["chats"] if "unreadable" in c])
    read = {c["id"]: c.get("entries") for c in p["chats"]}; other = [o["id"] for o in p["opened"] if "entries" in o and o["entries"] != read[o["id"]]]; say(not other, f"{p['step']}: the engine shows what the file shows", other)
own = [p["own"] for p in passes if p["own"]]
if len(own) > 1:
    say(own[-1]["account_pins"] is not None, "17 finds the accounts chosen for chats again after 16.1", own[-1]); say(bool(own[-1]["folder_choices"]) and own[-1]["opens_without"] is False, "17 finds the folder's choice again after 16.1", own[-1])
# The files: between two passes no line of a chat may have gone, and no other file either.
stages = sorted(glob.glob(f"{root}/files-*"))
for a, b in zip(stages, stages[1:]):
    pair = f"{os.path.basename(a)} -> {os.path.basename(b)}"; missing, lines, was = [], [], 0
    for folder, _, names in os.walk(a):
        if "/library-index/run-" in folder + "/": continue  # made anew at every start, under the name of that start
        for n in names:
            old = os.path.join(folder, n); new = os.path.join(b, os.path.relpath(old, a))
            if n.endswith((".lock", "-wal", "-shm", ".tmp")): continue
            was += 1
            if not os.path.exists(new): missing.append(os.path.relpath(old, a)); continue
            if n.endswith(".jsonl") and "/sessions/" in old:
                ids = lambda f: {j.get("id") for j in map(json.loads, filter(None, (l.strip() for l in open(f)))) if j.get("type") not in ("title",)}
                if ids(old) - ids(new): lines.append((n, len(ids(old) - ids(new))))
    say(not missing, f"{pair}: no file gone ({was})", missing); say(not lines, f"{pair}: no entry of any chat gone", lines)
sys.exit(1 if bad else 0)
