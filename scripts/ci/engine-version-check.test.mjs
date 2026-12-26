// Parser tests, no network. Run: node --test scripts/ci/engine-version-check.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse, compareTags, keywordLines, render, repoSlug, REPLAY_COMMAND } from "./engine-version-check.mjs";

const feed = [
  { tag_name: "v19.8.4", html_url: "u4", body: "## Fixed\n- Fixed a rendering glitch\n- RPC: `set_model` now returns the thinking level" },
  { tag_name: "v19.9.0-rc1", prerelease: true, body: "- wire change" },
  { tag_name: "v19.8.3", html_url: "u3", body: "- Settings: new `tools.commands` default\n- Speedup" },
  { tag_name: "v19.8.5", draft: true, body: "- rpc secret" },
  { tag_name: "v19.8.2", html_url: "u2", body: "- Pinned one, rpc mention" },
  { tag_name: "v19.8.10", html_url: "u10", body: "nothing relevant (build: success)" },
  { tag_name: "v19.7.1", body: "old" },
];

test("counts releases behind, ignores drafts and prereleases, sorts numerically", () => {
  const r = analyse(feed, "v19.8.2");
  assert.equal(r.latest, "v19.8.10");
  assert.equal(r.behind, 3);
  assert.deepEqual(r.newerTags, ["v19.8.3", "v19.8.4", "v19.8.10"]);
  assert.equal(r.upToDate, false);
  assert.equal(r.behindIsLowerBound, false);
});

test("collects only notes that mention rpc/wire/protocol/ui/settings, not the pin's own", () => {
  const r = analyse(feed, "v19.8.2");
  assert.deepEqual(r.wireChanges.map((c) => c.tag), ["v19.8.4", "v19.8.3"]);
  assert.match(r.wireChanges[0].lines[0], /RPC: `set_model`/);
});

test("keyword match is by whole word", () => {
  assert.deepEqual(keywordLines("- built the guide\n- ui tweak\n- bruise"), ["ui tweak"]);
});

test("up to date when the pin is the newest", () => {
  const r = analyse(feed, "v19.8.10");
  assert.equal(r.upToDate, true);
  assert.equal(r.behind, 0);
  assert.match(render(r), /up to date/);
});

test("flags a lower bound when the pin is not in the feed page", () => {
  const r = analyse(feed.slice(0, 1), "v19.1.0");
  assert.equal(r.behindIsLowerBound, true);
  assert.match(render(r), /at least 1 release/);
});

test("report names the replay command and never a bump", () => {
  const text = render(analyse(feed, "v19.8.2"));
  assert.ok(text.includes(REPLAY_COMMAND));
  assert.match(text, /never changes the pin/);
});

test("version compare and repo slug", () => {
  assert.ok(compareTags("v19.8.10", "v19.8.9") > 0);
  assert.equal(repoSlug("https://github.com/can1357/oh-my-pi"), "can1357/oh-my-pi");
  assert.throws(() => repoSlug("https://example.com/x"));
  assert.throws(() => analyse({}, "v1.0.0"));
});
