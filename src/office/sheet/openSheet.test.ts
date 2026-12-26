import assert from "node:assert/strict";
import { test } from "node:test";
import { takeBack } from "../history";
import { blankSheet } from "./model";
import { changeShape, contentOf, openSheet, readForAi, setCells } from "./openSheet";
import { readSheetFile } from "./xlsxRead";
import { writeSheetFile } from "./xlsxWrite";

// Items 18 and 19: neither writer's change is lost, and what is saved is what is opened again.
test("the AI does not write over what the person wrote since it read, and both changes reach the file", async () => {
  const sheet = openSheet(blankSheet(), null, null);
  setCells(sheet, { cells: { A1: "007", B2: 100, B3: "=B2*2" } }, "person");
  readForAi(sheet);
  setCells(sheet, { cells: { B2: 200 } }, "person");
  // An AI write elsewhere in between must not make the person's change count as read.
  setCells(sheet, { cells: { F9: "elsewhere" } }, "ai");
  setCells(sheet, { cells: { F9: "" } }, "ai");
  changeShape(sheet, { change: "insert", axis: "rows", at: 1 }, "person");
  const done = setCells(sheet, { cells: { B2: 5, C3: "ai" } }, "ai");
  assert.match(done.said, /Left alone: B2/);
  // Rows the person wrote in since the read are not deleted with it, and taking the AI's write back leaves the person's later one.
  assert.throws(() => changeShape(sheet, { change: "delete", axis: "rows", at: 2 }), /Nothing was deleted/);
  readForAi(sheet);
  const mine = setCells(sheet, { cells: { E1: "ai first" } }, "ai");
  setCells(sheet, { cells: { E1: "person later" } }, "person");
  await mine.undo!();
  assert.match(readForAi(sheet), /E1: person later/);
  setCells(sheet, { cells: { E1: "" } }, "person");
  // Item 20: what the AI changed is listed, and taken back from the list.
  setCells(sheet, { cells: { G1: "from ai" } }, "ai");
  const last = sheet.history.at(-1)!;
  assert.match(last.what, /G1: empty → from ai/);
  assert.equal(await takeBack(last), null);
  assert.doesNotMatch(readForAi(sheet), /G1:/);
  const cells = readSheetFile("t.xlsx", writeSheetFile(null, null, contentOf(sheet)).bytes).content.sheets[0]!.cells;
  assert.deepEqual(Object.fromEntries(Object.entries(cells).map(([ref, c]) => [ref, c.raw])), { A2: "007", B3: "200", C4: "ai", B4: "=B3*2" });
});
