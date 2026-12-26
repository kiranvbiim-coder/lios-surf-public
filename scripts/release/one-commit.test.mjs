import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { freshBuildNumber, versionOf } from "./one-commit.mjs";

test("a number that was installed or is a save point is not built again", () => {
  const root = mkdtempSync(join(tmpdir(), "lios-build-number-"));
  const git = (...args) => assert.equal(spawnSync("git", ["-c", "user.name=Quinn", "-c", "user.email=quinn@example.com", ...args], { cwd: root }).status, 0, args.join(" "));
  const number = (build) => writeFileSync(join(root, "engineering/build-number.json"), JSON.stringify({ build }));
  try {
    mkdirSync(join(root, "engineering")); number(18);
    git("init", "-q"); git("add", "-A"); git("commit", "-qm", "one");
    git("tag", "installed-17.1"); git("tag", "save-18");
    assert.throws(() => freshBuildNumber(root), /build 18 is out already \(save-18\)/);
    number(17); assert.throws(() => freshBuildNumber(root), /installed-17\.1/);
    number(19); assert.equal(freshBuildNumber(root), 19);
    git("tag", "installed-19"); number("19.1"); assert.equal(freshBuildNumber(root), "19.1", "a cure of an installed build has a number of its own");
    git("tag", "installed-19.1"); assert.throws(() => freshBuildNumber(root), /installed-19\.1/);
    number(1); assert.equal(freshBuildNumber(root), 1, "another number that begins the same");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the version the updater compares rises with the build number, and with its cure", () => {
  assert.deepEqual(["24", "24.1", "25"].map(versionOf), ["0.1.2400", "0.1.2401", "0.1.2500"]);
});
