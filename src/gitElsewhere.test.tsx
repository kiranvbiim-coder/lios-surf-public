import assert from "node:assert/strict";
import { test } from "node:test";
import { sendQuestion, standsTo } from "./Git";
import type { GitElsewhere } from "./ipc";

const e = (more: Partial<GitElsewhere>): GitElsewhere => ({ remote: "origin", address: "https://example.com/n.git", upstream: "origin/main", ahead: 0, behind: 0, branches: ["main"], ...more });

test("how a branch stands to its copy elsewhere is one sentence, and sending says what goes where", () => {
  assert.match(standsTo(e({ remote: null })), /no copy elsewhere yet/);
  assert.equal(standsTo(e({ upstream: null, ahead: 1 })), "This branch was never sent. It has 1 commit that is only here.");
  assert.equal(standsTo(e({ upstream: null, ahead: 3 })), "This branch was never sent. It has 3 commits that are only here.");
  assert.equal(standsTo(e({ ahead: 2, behind: 1 })), "2 commits only here, 1 commit only there.");
  assert.equal(standsTo(e({ behind: 1 })), "1 commit only there.");
  assert.match(standsTo(e({})), /Both are the same/);
  assert.equal(sendQuestion(e({ ahead: 1 }), "main"), "Send 1 commit of the branch main to https://example.com/n.git? Everyone who can see it there will see it.");
});
