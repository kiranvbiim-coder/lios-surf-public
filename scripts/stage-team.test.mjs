// Run: node --test scripts/stage-team.test.mjs
// The team part of a package: whatever is missing, half, foreign or changed after its sum was taken stops the build. Made-up files; the real ones are
// looked at by the build itself.
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lookInto, names, NOTICES, packApart, sums, threeOf } from "./stage-team.mjs";

const T = "linux-x64", size = { "helper.js": 120_000, "worker.js": 6_000, "lios-link": 1_100_000 };

/** An app as the build makes it, with the sums of its three files in its program. */
function made() {
  const app = mkdtempSync(join(tmpdir(), "lios-pack-")), dir = join(app, "Contents/Resources/team");
  for (const d of [dir, join(app, "Contents/Resources/notices"), join(app, "Contents/MacOS")]) mkdirSync(d, { recursive: true });
  for (const [name, n] of Object.entries(size)) writeFileSync(join(dir, name), Buffer.alloc(n, name));
  for (const name of NOTICES) writeFileSync(join(app, "Contents/Resources/notices", name), "words");
  const three = threeOf(dir, T), want = sums(three);
  writeFileSync(join(app, "Contents/MacOS/lios-desktop"), Buffer.concat([Buffer.from("before"), Buffer.from(want.replaceAll(",", ""), "hex"), Buffer.from("after")]));
  return { app, dir, want, look: (more) => lookInto(app, T, { want, ...more }) };
}
const says = (r, words) => { assert.equal(r.ok, false); assert.ok(r.lines.some((l) => l.includes(words)), r.lines.join("; ")); };

test("a whole one passes, and its sums stand in the order in which the app takes them", () => {
  const a = made();
  assert.deepEqual(a.look().lines.length, 3);
  assert.equal(a.look().ok, true);
  assert.deepEqual(names("windows-x64"), ["helper.js", "worker.js", "lios-link.exe"]);
  assert.match(a.want, /^[0-9a-f]{64},[0-9a-f]{64},[0-9a-f]{64}$/);
});

test("each file that is missing or half stops the packing by its name", () => {
  for (const name of Object.keys(size)) {
    const a = made();
    writeFileSync(join(a.dir, name), "half");
    assert.throws(() => threeOf(a.dir, T), new RegExp(`team part can't be packed: ${name} has only 4 bytes`));
    rmSync(join(a.dir, name));
    assert.throws(() => threeOf(a.dir, T), new RegExp(`team part can't be packed: ${name} is missing`));
    says(a.look(), "instead of");
  }
});

test("a finished app without the team part, with another file, or with a file changed after its sum is refused", () => {
  const none = made(); rmSync(none.dir, { recursive: true }); says(none.look(), "would have no teams");
  const more = made(); writeFileSync(join(more.dir, "bunfig.toml"), "preload = 'x'"); says(more.look(), "bunfig.toml");
  const other = made(); appendFileSync(join(other.dir, "worker.js"), "x"); says(other.look(), "worker.js was changed after its sum"); says(other.look({ want: undefined }), "would refuse to start it");
  const old = made(); writeFileSync(join(old.app, "Contents/MacOS/lios-desktop"), "an app of before"); says(old.look(), "sum is built into the app");
  const leak = made(); appendFileSync(join(leak.dir, "helper.js"), "/Users/somebody/x.ts"); says(leak.look(), 'helper.js holds "/Users/"'); assert.throws(() => threeOf(leak.dir, T), /helper.js holds "\/Users\/"/);
  const bare = made(); rmSync(join(bare.app, "Contents/Resources/notices", NOTICES[0])); says(bare.look(), "TEAM-LINK-NOTICE.txt is missing");
});

test("packing leaves no packages in team/, also when it fails: the window's screens find the one React of the app", { skip: process.platform === "win32" }, () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lios-two-"))), team = join(root, "team"), out = join(root, "out"), engine = join(root, "engine"), wrote = join(root, "where");
  for (const d of [join(root, "node_modules/react"), join(team, "ui"), join(team, "tools"), out]) mkdirSync(d, { recursive: true });
  writeFileSync(join(root, "node_modules/react/index.js"), "");
  const react = () => createRequire(join(team, "ui/parts.js")).resolve("react");
  // In place of the engine: `install` makes a React where it stands, as the real one does; the second call packs, or fails.
  const pretend = (second) => { writeFileSync(engine, `#!/bin/sh\nif [ "$1" = install ]; then mkdir -p node_modules/react && touch node_modules/react/index.js && pwd > "${wrote}"; else ${second}; fi\n`); chmodSync(engine, 0o755); };
  const pack = () => packApart({ team, out, engine, env: { PATH: process.env.PATH } });
  const clean = () => { assert.equal(existsSync(join(team, "node_modules")), false); assert.equal(react(), join(root, "node_modules/react/index.js")); assert.equal(existsSync(readFileSync(wrote, "utf8").trim()), false); };
  pretend(`test -f node_modules/react/index.js && touch "${out}/helper.js"`); pack(); clean(); assert.ok(existsSync(join(out, "helper.js")));
  pretend("exit 3"); assert.throws(pack, /packing helper.js and worker.js failed/); clean();
  mkdirSync(join(team, "node_modules/react"), { recursive: true });
  assert.throws(pack, /delete that folder and build again/); assert.ok(existsSync(join(team, "node_modules/react")), "what a person put there is not deleted");
});
