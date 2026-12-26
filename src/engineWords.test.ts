import { test } from "node:test";
import assert from "node:assert/strict";
import { errorWords, noticeWords } from "./engineWords";

test("each known note of the engine is said in our words, and what concerns no one is not shown", () => {
  const headroom = "compaction: Compaction cannot create headroom — pausing automatic maintenance. The system prompt and always-sent tool schemas alone exceed the recovery band; reduce fixed context or adjust compaction.modelThresholds.";
  assert.deepEqual(noticeWords(headroom, "warning"), { text: "This AI holds too little for LiOS-Surf. Choose another AI.", tone: "error", chooseAi: true });
  assert.equal((noticeWords("compaction: Compaction dead-end recovery: dropped 2 attached images so maintenance could make progress.", "info") as { text: string }).text, "This chat has got long, older parts are being shortened.");
  assert.equal((noticeWords("compaction: This provider needs a shorter history. Use /compact before retrying.", "warning") as { chooseAi?: boolean }).chooseAi, true);
  assert.equal((noticeWords("Fast mode was refused for the account serving this turn", "warning") as { text: string }).text, "Faster answers are not offered for this AI, so it answers at the normal speed.");
  assert.match((noticeWords("advisor: Advisor \"a\" quota exhausted", "warning") as { text: string }).text, /second AI has reached its limit/);
  assert.equal(noticeWords("prewalk: Prewalk: switched to x/y after first edit call.", "info"), null);
  // What an add-on, a command or a Suite says is never touched; only a warning full of programmers' words is put into ours.
  for (const [line, level] of [["Heads up: the build is running", "warning"], ["Nobody answered: false, undefined, 1", "warning"], ["Exported to /tmp/a.html", "info"], ["It broke at ~/plan with [hidden]", "error"], ["something.newThing happened", "info"]] as const)
    assert.equal(noticeWords(line, level), "as-is", line);
  assert.equal((noticeWords("gateway: context_size_exceeded while compaction.modelThresholds", "warning") as { text: string }).text, "Something did not work as it should. The answer may still come.");
});

test("why a turn failed is said in our words with a way on, never the raw line", () => {
  for (const [raw, words, ai] of [
    ["Prompt is too long: Provided 28,711 tokens, but the maximum allowed is 8,192 (context_size_exceeded)", /more than this AI can take in/, true],
    ["401 Unauthorized: invalid api key", /did not accept your sign-in/, true],
    ["429 rate_limit_error", /reached its limit/, true],
    ["529 overloaded_error", /busy or has a problem/, undefined],
    ["TypeError: fetch failed", /could not be reached/, undefined],
    ["model claude-x not found", /not available to you/, true],
    ["TypeError: kaboom_in_module at x.y", /could not finish this/, true],
    ["The model could not be reached.", /^The model could not be reached\.$/, undefined],
  ] as const) {
    const said = errorWords(raw);
    assert.match(said.text, words, raw);
    assert.equal(said.chooseAi, ai, raw);
    assert.ok(!said.text.includes("tokens"), raw);
  }
});
