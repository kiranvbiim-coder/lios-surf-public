import assert from "node:assert/strict";
import { test } from "node:test";
import { writeNewDeck } from "./newPptx";
import { patchDeckFile, readDeckFile } from "./pptx";
import type { Slide } from "./model";

const slide = (id: string, layout: Slide["layout"], title: string, more: Partial<Slide> = {}): Slide => ({ id, layout, title, subtitle: "", bullets: [], notes: "", ...more });
const words = (slides: readonly Slide[]) => slides.map(({ id: _, ...rest }) => rest);

test("a deck opened, changed and saved keeps every word, and saving it unchanged writes the same file", async () => {
  const made = [slide("a", "title", "Plan", { subtitle: "2027" }), slide("b", "bullets", "Steps", { bullets: ["One & <two>", "Three"], notes: "Say this" }), slide("c", "bullets", "Gone", { bullets: ["x"] })];
  const bytes = await writeNewDeck(made);
  const read = readDeckFile(bytes).slides;
  assert.deepEqual(words(read), words(made));
  assert.equal(patchDeckFile(bytes, read).bytes, bytes);

  const next = [{ ...read[1]!, bullets: ["One & <two>", "Three", "Four"] }, read[0]!, slide("n1", "bullets", "New", { bullets: ["y"] })];
  const saved = patchDeckFile(bytes, next);
  assert.deepEqual(saved.lost, []);
  assert.deepEqual(words(readDeckFile(saved.bytes).slides), words(next));

  assert.match(patchDeckFile(bytes, [...read, slide("n2", "bullets", "N", { notes: "kept?" })]).lost.join(" "), /notes on new slides/i);
});
