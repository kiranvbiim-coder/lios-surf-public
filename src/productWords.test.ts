import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { brand } from "./brand";
import { ux } from "./uxText";
import coverage from "../engineering/coverage.json";

/** The engine's own product name: never on a person's screen (design rule R20). Paths such as ~/.omp are not words. */
export const PRODUCT_WORD = /(?<![\w./-])(?:OMP|oh-my-pi)(?![\w-])|(?<![\w./'"-])omp(?![\w/'"-]|\.\w)/;

test("the shipped window source has no string literal that names the engine's product", () => {
  const files = readdirSync("src").filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !["brand.ts", "mask.ts"].includes(f));
  const hits: string[] = [];
  for (const f of files) {
    readFileSync(join("src", f), "utf8").split("\n").forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "");
      for (const m of code.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1|>([^<>{}]+)</g)) if (PRODUCT_WORD.test(m[2] ?? m[3] ?? "")) hits.push(`${f}:${i + 1}: ${m[0]}`);
    });
  }
  assert.deepEqual(hits, []);
});

test("no words of the sign-in in the app's host name the engine", () => {
  for (const f of ["crates/lios-engine/src/signin.rs", "crates/lios-engine/src/accounts.rs", "src-tauri/src/signin.rs", "src-tauri/src/accounts.rs"]) {
    const shipped = readFileSync(f, "utf8").split("#[cfg(test)]\nmod ")[0].replace(/^\s*\/\/.*$/gm, "");
    const words = [...shipped.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) => m[1]);
    assert.ok(words.length > 0, f);
    // The one value that is taken out of the address.
    assert.deepEqual(words.filter((w) => /\bomp\b|oh.?my.?pi/i.test(w) && w !== "originator=omp"), [], f);
  }
});

test("the data the window carries (coverage notes, plain-words table) never says OMP or omp", () => {
  for (const [name, e] of Object.entries(coverage.terminalOnlySlash as Record<string, { where?: string }>)) assert.equal(PRODUCT_WORD.test(e.where ?? ""), false, `${name}: ${e.where}`);
  for (const text of JSON.stringify(coverage).match(/"where": "[^"]*"/g) ?? []) assert.equal(PRODUCT_WORD.test(text), false, text);
  for (const v of Object.values(ux)) if (typeof v === "string") assert.equal(PRODUCT_WORD.test(v), false, v);
});

test("text that comes from the engine is shown with its name swapped", () => {
  assert.equal(PRODUCT_WORD.test(brand("Continue in OMP's terminal")), false);
  assert.equal(PRODUCT_WORD.test(brand("omp will now restart; see oh-my-pi docs")), false);
});

test("the engine's real command list and every settings description read clean on screen after the window's name filter", () => {
  const commands = JSON.parse(readFileSync("engineering/engine-commands.json", "utf8")) as { name: string; description: string | null }[];
  assert.ok(commands.length >= 40);
  for (const c of commands) assert.equal(PRODUCT_WORD.test(brand(c.description ?? "")), false, `/${c.name}: ${brand(c.description ?? "")}`);
  const catalog = JSON.parse(readFileSync("engineering/settings-catalog.json", "utf8")).settings as Record<string, { description?: string }>;
  const bad = Object.entries(catalog).filter(([, d]) => PRODUCT_WORD.test(brand(d.description ?? ""))).map(([k, d]) => `${k}: ${brand(d.description ?? "")}`);
  assert.deepEqual(bad, []);
});
