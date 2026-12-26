import assert from "node:assert/strict";
import { test } from "node:test";
import { changedFor, labelled, type Links, type Seen } from "./model";

const cell = (row: number, col: number, shown: string): Seen => ({ sheet: "S", row, col, ref: `${"ABC"[col]}${row + 1}`, shown });
const links = (seen: Seen[]): Links => ({
  sheets: { key: { title: "Budget.xlsx", folders: [], cells: labelled(seen) } },
  links: [{ target: "doc", sheet: "key", title: "Budget.xlsx", cell: { at: "S!B2", row: "Rent", column: "Cost" }, written: "1,200" }],
});

test("a number is followed by its labels, not by its address", () => {
  const moved = [cell(0, 1, "Cost"), cell(1, 0, "Food"), cell(1, 1, "37"), cell(2, 0, "Rent"), cell(2, 1, "1,300")];
  assert.deepEqual(changedFor(links(moved), "doc").map((c) => c.now), ["1,300"]);
});

test("a number whose labels are gone or now stand twice is not guessed", () => {
  const twice = [cell(0, 1, "Cost"), cell(1, 0, "Rent"), cell(1, 1, "37"), cell(2, 0, "Rent"), cell(2, 1, "1,300")];
  assert.deepEqual(changedFor(links(twice), "doc").map((c) => c.now), [null]);
});

test("a decimal comma is not thrown away", () => {
  const all = links([cell(0, 1, "Cost"), cell(1, 0, "Rent"), cell(1, 1, "15")]);
  all.links[0]!.written = "1,5";
  assert.deepEqual(changedFor(all, "doc").map((c) => c.now), ["15"]);
});
