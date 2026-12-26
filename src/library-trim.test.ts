import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error the engine's extension, plain script
import { trim } from "../crates/lios-engine/src/library-trim.js";

const description = "Delegate.\n# Available Agents\n- `scout` (default): looks\n- `finance-lead` (tools: read, ask): Front door for finance work, with a plan. Use for research and deals.\n- `gl-reconciler`: matches\n  accounts\n- `rare-one`: law\n\n## Next\nwords";
const skills = "Read them.\n<skills>\n- comps-analysis: Build a comparable companies table with multiples. Use when the person asks to value a company against its peers, or for a trading comps sheet in a spreadsheet, with formulas and notes.\n- mine: Mine. Never shortened because it is the person's own, however long the sentence after it may be going on and on and on and on and on and on and on.\n</skills>";

test("helpers found by field leave the list, the rest stay; the library's skill lines are cut to their first sentence", () => {
  const payload = { messages: [{ role: "system", content: skills }, { role: "user", content: skills }], tools: [{ function: { name: "task", description } }, { function: { name: "read", description: "- `rare-one`" } }] };
  const out = trim(payload, new Set(["gl-reconciler", "rare-one"]), new Set(["comps-analysis"]), "skill://library-index/<field>.md", new Set(["finance-lead"]));
  const said = out.tools[0].function.description;
  assert.ok(said.includes("`scout`") && said.includes("`finance-lead`"));
  assert.ok(!said.includes("gl-reconciler") && !said.includes("accounts") && !said.includes("`rare-one`"));
  assert.match(said, /2 more helpers are started by name like these; their names, by field: skill:\/\/library-index\/<field>\.md\n\n## Next/);
  assert.ok(said.includes("- `finance-lead`: Front door for finance work, with a plan.\n") && !said.includes("research and deals"));
  assert.equal(out.tools[1].function.description, "- `rare-one`");
  assert.ok(out.messages[0].content.includes("- comps-analysis: Build a comparable companies table with multiples.\n"));
  assert.ok(out.messages[0].content.includes("- mine: Mine. Never shortened because it is the person's own, however long"));
  assert.equal(out.messages[1].content, skills);
  assert.equal(payload.tools[0].function.description, description);
});
