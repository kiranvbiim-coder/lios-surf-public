// On real cores: the person's own document, shared with one of two others.
import { expect, test } from "bun:test";
import { Crew } from "../../team/test/app/doc-crew.ts";
import { DocDesk } from "../../team/ui/doc/desk.ts";
import { normal, openDoc } from "../office/doc/openDoc";
import { readMarkdown } from "../office/doc/markdown";
import { shareDocument } from "./shareDocument";
import { whoHas } from "./who";

test("a shared document arrives whole with the one named, not with the other, and the own one stays", async () => {
  const c = await Crew.of("Anna", "Ravi"), olga = c.t("Olga");
  const own = openDoc(readMarkdown("# Quote\n\nWe ask **12** lamps.\n\n- one\n- two\n", normal).blocks, "quote"), before = JSON.stringify(own.blocks());
  const to = { source: olga, docs: olga.docs, checked: () => false, show: () => {} };
  await expect(shareDocument(to, "Quote for Mehta", [], own.host.doc)).rejects.toThrow("Choose who");
  const id = await shareDocument(to, "Quote for Mehta", [c.me("Anna")], own.host.doc);
  await c.round();
  expect(c.row("Ravi", id)).toBeUndefined();
  const anna = await DocDesk.open(c.t("Anna"), c.t("Anna").docs, id, { quiet: true });
  expect(anna.host.doc.getXmlFragment("doc").toString()).toBe(own.host.doc.getXmlFragment("doc").toString());
  expect(anna.host.doc.getXmlFragment("doc").toString()).toContain("lamps");
  expect(JSON.stringify(own.blocks())).toBe(before);
  const row = c.row("Anna", id)!;
  expect(whoHas(row.people, c.me("Anna"), c.t("Anna").people())).toBe("You and Olga");
  expect(whoHas([c.me("Anna")], c.me("Anna"), [])).toBe("Only you");
}, 60_000);

test("only the named can open it: not the owner whose computer numbers everything", async () => {
  const c = await Crew.of("Anna", "Ravi"), anna = c.t("Anna");
  const own = openDoc(readMarkdown("Salary of Ravi: 4711\n", normal).blocks, "note");
  const id = await shareDocument({ source: anna, docs: anna.docs, checked: () => false, show: () => {} }, "For Ravi", [c.me("Ravi")], own.host.doc);
  await c.round();
  expect(c.row("Ravi", id)).toBeDefined();
  expect(c.row("Olga", id)).toBeUndefined();
  await expect(DocDesk.open(c.t("Olga"), c.t("Olga").docs, id, { quiet: true })).rejects.toThrow();
  const olga = c.net.node("Olga").c, records = [...olga.set].filter((h) => h.rec.type === "change" && h.rec.doc === id);
  expect(records.length).toBeGreaterThan(0); // she carries them
  for (const h of records) expect(olga.read(h)).toBe("NO_KEY");
}, 60_000);
