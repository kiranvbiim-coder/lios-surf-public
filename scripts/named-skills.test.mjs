// Every skill the standing words name is in the library that ships; a name without its skill sends the AI after nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
/** The names after "skill": `read the skill guide-me`, `skill://guide-me`. */
export const namedSkills = (words) => [...new Set([...words.matchAll(/\bskill(?:s)?(?::\/\/| )([a-z0-9]+(?:-[a-z0-9]+)+)/g)].map((m) => m[1]))];

test("every skill named in the standing words and the host's rules is shipped", () => {
  const engine = read("crates/lios-engine/src/engine.rs");
  const rules = ["MEMORY_RULE", "OPEN_RULE", "RESULT_RULE"].map((name) => {
    const found = engine.match(new RegExp(`const ${name}: &str = "((?:[^"\\\\]|\\\\.)*)";`));
    assert.ok(found, `${name} is not where this case reads it`);
    return found[1];
  });
  const named = namedSkills([read("docs/research-first/standing.txt"), ...rules].join("\n"));
  const shipped = new Set(JSON.parse(read("resources/library/manifest.json")).entries.filter((e) => e.kind === "skill" && !e.pack).map((e) => e.name));
  assert.ok(named.includes("research-first") && named.includes("guide-me"), `the standing words are read: ${named}`);
  assert.deepEqual(named.filter((name) => !shipped.has(name)), []);
});
