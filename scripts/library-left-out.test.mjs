// The library as it is shipped: nothing in it names a left-out skill or helper, or a tool the app does not have, and no finance text asks for a call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { LEFT_OUT } from "./library-changes.mjs";
import { changeText, deadNames } from "./library-checks.mjs";

const at = (path) => new URL(`../resources/library/${path}`, import.meta.url);
const shipped = JSON.parse(readFileSync(at("manifest.json"), "utf8")).entries.map((e) => ({ ...e, text: () => readFileSync(at(e.path), "utf8") }));

test("nothing kept points to what is left out or not there", () => assert.deepEqual(deadNames(shipped, LEFT_OUT), []));

test("each kind of dead name and each call is found; a line that forbids a call is not", () => {
  const agent = (skills, body = "") => ({ path: "agents/a.md", kind: "agent", name: "a", text: () => `---\nname: a\ndescription: d\ntools: read, teleport\nspawns: ghost\nskills: ${skills}\n---\n${body}` });
  const skill = (body, name = "kept") => ({ path: `skills/${name}/SKILL.md`, kind: "skill", name, text: () => body });
  const said = (...entries) => deadNames(entries, LEFT_OUT).join("\n");
  const lists = said(agent("kept, strip-profile, dcf-model"), skill("fine"));
  for (const part of ["the skill strip-profile", "names dcf-model", "the helper ghost", "the tool teleport"]) assert.ok(lists.includes(part), `${part} in:\n${lists}`);
  assert.ok(!lists.includes("the skill kept"));
  assert.ok(said(skill("x", "dcf-model")).includes("still in the library"));
  for (const bad of ["Follow the dcf-model skill", "Ask the nav MCP", "use yfinance", "Raise the price target", "**Direction**: Long ideas", "PT to $285", "Strong Invest"]) assert.notEqual(said(skill(bad)), "", bad);
  for (const good of ["Give no rating, price target, or buy or sell call.", "p.font.size = Pt(9)", "Long-term debt", "Hold period", "a DCF model"]) assert.equal(said(skill(good)), "", good);
});

test("a passage that is gone or there twice is not changed in silence", () => {
  assert.deepEqual(changeText("a b c", [["b", "x"]]), { text: "a x c" });
  assert.deepEqual(changeText("a b c", [{ from: "b", to: null, put: "z" }]), { text: "a z" });
  assert.ok(changeText("a b b", [["b", "x"]]).missing && changeText("a", [["b", "x"]]).missing && changeText("a", [{ line: "b" }]).missing);
});
