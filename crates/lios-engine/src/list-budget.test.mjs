import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const load = async (own, used) => (await import(`data:text/javascript,${encodeURIComponent(readFileSync(new URL("./list-budget.js", import.meta.url), "utf8")
  .replace('["OURS"]', JSON.stringify(own)).replace('["USED"]', JSON.stringify(used)))}`)).lean;
const system = "<skills>\n- mine: WORDS-OF-MINE\n- theirs-used: WORDS-USED\n- theirs: WORDS-OF-THEIRS\n</skills>";

test("another program's skill says nothing of itself in the instructions unless the person has started it", async () => {
  const sent = (await load(["mine"], ["theirs-used"]))({ system }).system;
  assert.ok(sent.includes("WORDS-OF-MINE") && sent.includes("WORDS-USED"), sent);
  assert.ok(!sent.includes("WORDS-OF-THEIRS") && !sent.includes("- theirs:"), sent);
  assert.ok(sent.includes("1 more skills from other programs"), sent);
});
