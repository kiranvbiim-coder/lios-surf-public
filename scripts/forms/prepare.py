#!/usr/bin/env python3
"""A copy of the test data for scripts/forms/run.sh. Never the person's own data: refuses any source outside ~/.lios-pi-test-home.
The copy names itself (not the original) in every saved path, and holds invented sign-ins: a real one renewed in a copy would sign the original out."""
import json, os, shutil, sqlite3, sys, time
source, root = os.path.realpath(sys.argv[1]), sys.argv[2]
allowed = os.path.realpath(os.path.expanduser("~/.lios-pi-test-home"))
if source != allowed: sys.exit("only the test home may be copied: " + allowed)
part = "Library/Application Support/com.examplecompany.lios-surf"
target = os.path.join(root, part)
shutil.copytree(os.path.join(source, part), target, symlinks=True)
old, new, changed = source.encode(), os.path.realpath(root).encode(), 0
for folder, _, names in os.walk(target):
    for name in names:
        path = os.path.join(folder, name)
        if os.path.islink(path) or ".db" in name: continue
        data = open(path, "rb").read()
        if old in data: open(path, "wb").write(data.replace(old, new)); changed += 1
db = sqlite3.connect(os.path.join(target, "profile/config/agent/agent.db"))
row = db.execute("select id, data from auth_credentials").fetchone()
def invented(n): return json.dumps({k: (int(time.time() * 1000) + 10**10 if k == "expires" else v if isinstance(v, int) else f"invented-{k}-{n}@example.test" if k == "email" else f"invented-{k}-{n}") for k, v in json.loads(row[1]).items()})
db.execute("update auth_credentials set data = ?, identity_key = 'invented:1'", (invented(1),))
db.execute("insert into auth_credentials (provider, credential_type, data, identity_key) values ('openai-codex', 'oauth', ?, 'invented:2')", (invented(2),))
db.execute("delete from cache"); db.commit(); db.execute("vacuum"); db.close()
print(f"copied; {changed} files name the copy now; two invented sign-ins")
