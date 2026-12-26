import assert from "node:assert/strict";
import { test } from "node:test";
import { openSheet, contentOf, setCells } from "./openSheet";
import { COLUMNS, isNumber, mayStand, plainWords, quoteHolds, readFrom } from "./sources";

test("a number in disguise is a number", () => {
  for (const raw of ["0.085", "8.5%", "1,200", "USD 45", "=0.085", "=1200*1", "=B6*0.085", "=B6+500", "=Sheet1!B2*1.2", "=ROUND(1234.5,0)"]) assert.ok(isNumber(raw), raw);
  for (const raw of ["=B6*B7", "=B6/1000", "=1-B8", "=SUM(D40:M40)", "=IF(B7=\"\",\"\",B6-B7)", "Net debt", "FY 2026", "=$B$13"]) assert.ok(!isNumber(raw), raw);
});

test("a quote holds the number at the scale its unit names", () => {
  assert.ok(quoteHolds("cash of $12.3 billion", 12300, "million USD"));
  assert.ok(!quoteHolds("cash of $12.3 billion", 12.3, "million USD"));
  assert.ok(quoteHolds("Total debt 4,512", 4512, "million USD", false, "in millions"), "a table's figure, its scale in the heading");
  assert.ok(!quoteHolds("Total debt 4,512", 4512, "million USD"), "no heading named");
  assert.ok(!quoteHolds("the company has 45 employees", 45, "million USD"));
  assert.ok(!quoteHolds("in 2026 revenue rose", 2026, "million USD", false, "in millions"));
  assert.ok(!quoteHolds("5 analysts agree on it", 0.05, "ratio"));
  assert.ok(!quoteHolds("a loss of USD (1,234)", 1234, "million USD", false, "in millions"));
  assert.ok(quoteHolds("a loss of USD (1,234)", -1234, "million USD", false, "in millions"));
  assert.ok(quoteHolds("the yield was 6.85%", 0.0685, "ratio"));
  assert.ok(!quoteHolds("the yield was 6.85%", 6.85, "ratio"));
  assert.ok(quoteHolds("₹2,100 crore of leases", 21000, "million INR"));
  assert.ok(!quoteHolds("revenue rose", 5, "million USD"));
});

test("a source without what its kind needs is refused, and a stranger's words stay words", () => {
  const web = { kind: "web", name: "Annual report", address: "https://x.example/r", as_of: "2026-03-31", unit: "million USD", quote: "total debt of 120 million" };
  assert.equal(typeof readFrom(web, "120", "million USD"), "object");
  assert.match(readFrom({ ...web, quote: "" }, "120", "million USD") as string, /quote/);
  assert.match(readFrom(web, "130", "million USD") as string, /does not stand/);
  assert.match(readFrom(web, "120", "million INR") as string, /unit/);
  assert.match(readFrom({ ...web, quote: "total debt ".repeat(28) }, "120", "million USD") as string, /300/);
  assert.match(readFrom({ kind: "assumed", unit: "ratio" }, "0.1", "ratio") as string, /reason/);
  const unproved = readFrom({ kind: "worked_out", reason: "wacc from B66:B71", checked: false, unit: "ratio" }, "0.1", "ratio");
  assert.ok(typeof unproved === "object" && unproved.kind === "assumed" && /not checked/.test(unproved.reason));
  assert.equal(plainWords('=HYPERLINK("http://x")'), ' =HYPERLINK("http://x")');
});

const valuation = () => openSheet({ kind: "spreadsheet", activeSheetId: "dcf", calculationMode: "automatic", sheets: [
  { id: "dcf", name: "DCF", names: {}, rowCount: 20, columnCount: 5, cells: { B3: { raw: "USD", format: null }, B6: { raw: "1000", format: null } } },
  { id: "src", name: "Sources", names: {}, rowCount: 20, columnCount: 12, cells: Object.fromEntries(COLUMNS.map((label, i) => [`${String.fromCharCode(65 + i)}1`, { raw: label, format: null }])) },
] }, null, null);
const cell = (sheet: ReturnType<typeof valuation>, tab: number, ref: string) => String(contentOf(sheet).sheets[tab]!.cells[ref]?.raw ?? "");
const filed = { kind: "filed", name: "20-F", address: "0001-26-1", as_of: "2026-03-31", unit: "million USD" };

test("without a source nothing at all is written", () => {
  const sheet = valuation();
  assert.throws(() => setCells(sheet, { cells: { B7: 50, B5: "=4*1000" }, from: { B7: filed } }, "ai"), /Nothing was written\. B5/);
  assert.equal(cell(sheet, 0, "B7"), "");
  assert.throws(() => setCells(sheet, { sheet: "Sources", cells: { B2: "x" } }, "ai"), /written by LiOS/);
});

test("a filed or typed figure stays, with the proposal beside it in Sources; the whole run is taken back as one", async () => {
  const sheet = valuation();
  setCells(sheet, { cells: { B7: 50 }, from: { B7: filed } }, "ai");
  setCells(sheet, { cells: { B5: 4120 }, from: { B5: { ...filed, unit: "million shares" } } }, "ai");
  const done = setCells(sheet, { cells: { B6: 999 }, from: { B6: filed } }, "ai");
  assert.match(done.said, /proposal: B6/);
  assert.equal(cell(sheet, 0, "B6"), "1000");
  assert.deepEqual([cell(sheet, 1, "A4"), cell(sheet, 1, "K4")], ["B6", "999"]);
  // The run may correct its own cell.
  setCells(sheet, { cells: { B7: 60 }, from: { B7: filed } }, "ai");
  assert.equal(cell(sheet, 0, "B7"), "60");
  assert.equal(cell(sheet, 1, "J2"), "60");
  // The person types over one; taking the run back leaves it.
  setCells(sheet, { cells: { B5: 4000 } }, "person");
  assert.equal(sheet.history.length, 1, "one entry for the run");
  assert.equal(await sheet.history[0]!.back!(), null);
  assert.deepEqual([cell(sheet, 0, "B7"), cell(sheet, 0, "B5"), cell(sheet, 0, "B6"), cell(sheet, 1, "A2"), cell(sheet, 1, "A4")], ["", "4000", "1000", "", ""]);
});

test("only a tab LiOS made locks the sheet; only the allowed functions stand in it", () => {
  const own = openSheet({ kind: "spreadsheet", activeSheetId: "a", calculationMode: "automatic", sheets: [
    { id: "a", name: "Sheet1", names: {}, rowCount: 9, columnCount: 5, cells: {} },
    { id: "s", name: "Sources", names: {}, rowCount: 9, columnCount: 5, cells: { A1: { raw: "Book", format: null } } },
  ] }, null, null);
  setCells(own, { cells: { B7: 5 } }, "ai");
  assert.equal(cell(own, 0, "B7"), "5");
  assert.equal(cell(own, 1, "A2"), "");
  for (const raw of ['=VALUE("0.085")', "=ROW(A85)/1000", "=RAND()", '=WEBSERVICE("http://x")', '=HYPERLINK("http://x")', "=B5*Other!A1", "5m", "1/12", "\u20135"]) assert.ok(mayStand(raw, false), raw);
  for (const raw of ["=SUM(D40:M40)/B5", '=IF(B7="","",B6*B7)', "=NPV(B11,D38:M38)", "FY 2026", "Net debt", "0.085"]) assert.equal(mayStand(raw, false), null, raw);
  assert.ok(mayStand("Net debt", true), "a figure's cell takes no words");
});
