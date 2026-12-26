import assert from "node:assert/strict";
import { test } from "node:test";
import type { Remembered } from "./ipc";
import { dayOf, folders, rememberedHere, whereItHolds } from "./memoryLogic";

const one = (id: string, text: string, folder = "", store: Remembered["store"] = "said"): Remembered => ({ bank: `${folder}-1`, store, id, text, at: "", folder, hidden: false });
const ALL = [one("1", "The Bank is closed on Fridays", "letters"), one("2", "Letters go to Vienna", "letters", "summary"), one("3", "Fridays are free", "home"), one("4", "Everywhere")];

test("a memory is found by any words in any order, and by its folder", () => {
  const ids = (find: string, folder = "") => rememberedHere(ALL, find, folder).map((m) => m.id).join();
  assert.equal(ids(""), "1,2,3,4");
  assert.equal(ids("fridays bank"), "1");
  assert.equal(ids("  fridays "), "1,3");
  assert.equal(ids("fridays", "home"), "3");
  assert.equal(ids("nothing"), "");
  assert.deepEqual(folders(ALL), ["home", "letters"]);
});

test("where a memory holds and its day are said in words", () => {
  assert.equal(whereItHolds(ALL[1]), "A summary the AI wrote, folder letters");
  assert.equal(whereItHolds(ALL[3]), "A fact");
  assert.equal(dayOf("2026-12-24 12:00:00"), "24 Dec 2026");
  assert.equal(dayOf("2026-12-24T12:00:00.000Z"), "24 Dec 2026");
  assert.equal(dayOf(""), "");
  assert.equal(dayOf("soon"), "");
});
