import { dcfCells } from "./valuationSheet";
// What the page builds (reviewer's F): the add-on's `valuation_inputs` for Apple and Infosys as answered on 25 December 2026, through `dcfSheet`,
// with the choices typed into the sheet afterwards, as a person or the AI would.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dcfSheet, type Financials, type InputRow, type Page } from "./company";
import rows from "./valuationInputs.fixture.json";
import { sheet, sheetText } from "./sheetValue";
import { showScreen, type Screen } from "../screens/contract";
import { sheetScreenId, standingSheets } from "./value";
import { finished } from "./finished";
import { verdict, verdictWords } from "./verdict";
import type { FiledHistory } from "./history";
import filed from "./filedHistory.fixture.json";
import { KEYS } from "../office/sheet/sources";
import { buildDcfSheet } from "./valuationSheet";

const page = (ticker: "AAPL" | "INFY", accounting: string): Page => {
  const company = { cik: 1, name: ticker, tickers: [ticker], sic: "3571", sicDescription: null };
  const income = { title: "income", company, statement: "income", periodicity: "annual", accounting, currency: "USD", scale: "units", periods: [{ key: "now", end: "2026-03-31", accessionNumber: "a" }], rows: [] } as unknown as Financials;
  return { company, filings: [], missing: [], notes: [], statements: { income }, inputs: rows[ticker] as InputRow[] };
};
const typed = (cells: Record<string, { raw: string; format: string | null }>, values: Record<string, string>) => {
  for (const [ref, raw] of Object.entries(values)) cells[ref] = { raw, format: null };
  return sheet(cells);
};

test("Apple as the page builds it: short-term loans and finance leases in the debt, long-term securities beside the business, growth fading", () => {
  const cells = dcfCells(dcfSheet(page("AAPL", "US GAAP")));
  const of = typed(cells, { B11: "0.1", B12: "0.025", D28: "0" });
  assert.equal(of("B7"), 24_845);
  assert.equal(of("B10"), 80_213);
  assert.ok(Math.abs(of("M23") - 0.025) < 1e-12);
  // The calculator (`dcf_sensitivity`) on the sheet's ten cash flows gave the enterprise value this rests on; net debt and the securities are added here.
  const flows = [..."DEFGHIJKLM"].map((c) => of(`${c}38`));
  const value = flows.reduce((sum, f, i) => sum + f / 1.1 ** (i + 1), 0) + flows[9]! * 1.025 / 0.075 / 1.1 ** 10;
  assert.ok(Math.abs(of("B47") - (value - 24_845 + 80_213) / 14_720.306) < 1e-9);
  assert.ok(Math.abs(of("B47") - 211.76400804642242) < 1e-9, `the calculator gave 211.764008 on the same flows; the sheet ${of("B47")}`);
});

test("Infosys as the page builds it: lease payments come off the cash flow, the lease debt is not counted, what is not filed stays needed", () => {
  const cells = dcfCells(dcfSheet(page("INFY", "IFRS")));
  assert.equal(cells.B61!.raw, "0");
  assert.match(cells.C61!.raw, /967 million/);
  assert.equal(cells.B60?.raw || undefined, undefined, "no debt line: needed, not 0");
  assert.equal(cells.D27?.raw || undefined, undefined, "no capital expenditure: needed");
  const of = typed(cells, { B60: "0", B8: "0", D27: "0.03", D28: "0", B11: "0.1", B12: "0.025" });
  assert.ok(Math.abs(of("D37") + of("D30") * 0.01727216) < 0.001, "lease payments taken off");
  assert.ok(of("B47") > 0);
});

// Reviewer's case for IFRS (decision A): a made-up shop chain whose rent is a third of its cost. Told the US way the rent is an operating cost and no debt
// enters; told the IFRS way the rent is out of EBITDA, the right-of-use asset wears out instead, and the year's payments come off the cash flow. Same firm.
test("a shop chain is worth about the same told the IFRS way and the US way", () => {
  const given = (value: number) => ({ value, origin: { kind: "default" as const } });
  const revenue = 1000, rent = 300, otherCost = 600, wear = 0.02, tax = 0.25;
  const base = { symbol: "SHOP", currency: "USD", price: given(0), shares: given(100), baseRevenue: given(revenue), netDebt: given(0), preferred: given(0), minority: given(0), nonOperating: given(0), wacc: given(0.1), terminalGrowth: given(0.02), startGrowth: given(0.02), taxRate: given(tax), capexPercent: given(wear), nwcPercent: given(0) };
  const us = sheet(buildDcfSheet({ ...base, ebitdaMargin: given((revenue - rent - otherCost) / revenue), daPercent: given(wear) }).sheets[0]!.cells);
  // IFRS: the leased assets' wear (much of the rent) is depreciation below EBITDA, the rest of the rent is interest; neither shows in operating cash.
  const assetWear = 0.26, interest = 0.04;
  const ifrs = sheet(buildDcfSheet({ ...base, ebitdaMargin: given((revenue - otherCost) / revenue), daPercent: given(wear + assetWear), leaseShare: given(assetWear + interest * (1 - tax)) }).sheets[0]!.cells);
  const gap = Math.abs(ifrs("B47") - us("B47")) / us("B47");
  assert.ok(gap < 0.01, `${ifrs("B47")} against ${us("B47")}`);
});

// FinanceCalc's cases (second reading of E1).
const appleRows = rows.AAPL as InputRow[];
const changed = (key: string, to: Partial<InputRow>) => appleRows.map((row) => (row.key === key ? { ...row, ...to } : row));
const appleWith = (values: Record<string, string>, inputs = appleRows) => {
  const cells = dcfCells(dcfSheet({ ...page("AAPL", "US GAAP"), inputs }));
  const of = typed(cells, { B11: "0.1", B12: "0.025", D28: "0", ...values });
  return { cells, of, text: (ref: string) => sheetText(cells, ref) };
};

test("Z1: finance leases already inside the long-term debt are not counted again, and net debt is the add-on's", () => {
  const whole = appleWith({});
  assert.equal(whole.of("B7"), 24_845);
  const inside = changed("finance_leases", { value: 15_000, counts: false, reason: "Not counted again: the company files them inside its long-term debt." })
    .map((row) => (row.key === "net_debt" ? { ...row, value: 23_389 } : row));
  const got = appleWith({}, inside);
  assert.equal(got.cells.B61!.raw, "0");
  assert.match(got.cells.C61!.raw, /Not counted again/);
  assert.equal(got.of("B7"), 23_389);
  assert.ok(Math.abs(got.of("B47") - 211.8629) < 1e-4, `${got.of("B47")}`);
});

test("Z2: no value while preferred shares, minority interest or short-term investments are needed", () => {
  for (const [ref, what] of [["B8", "preferred shares"], ["B9", "minority interest"], ["B63", "short-term investments"]] as const) {
    const got = appleWith({ [ref]: "" });
    assert.ok(Number.isNaN(got.of("B47")), `${ref}: ${got.of("B47")}`);
    assert.match(got.text("B41"), new RegExp(what));
  }
  const cells = dcfCells(dcfSheet(page("INFY", "IFRS")));
  const open = typed({ ...cells }, { B60: "0", D27: "0.03", D28: "0", B11: "0.1", B12: "0.025" });
  assert.ok(Number.isNaN(open("B47")));
  const known = typed({ ...cells }, { B60: "0", B8: "0", D27: "0.03", D28: "0", B11: "0.1", B12: "0.025" });
  assert.ok(Math.abs(known("B47") - 10.288731729991) < 1e-9, `${known("B47")}`);
  const unsaid = appleWith({}, appleRows.filter((row) => row.key !== "short_term_investments"));
  assert.match(sheetText(unsaid.cells, "C63"), /^Needed/);
});

test("Z3: a rate typed as a whole number or below nothing gives no value and is named", () => {
  for (const [values, what] of [[{ D26: "17" }, "tax rate"], [{ D24: "33" }, "EBITDA margin"], [{ H26: "17" }, "tax rate"], [{ B11: "-0.05", B12: "-0.1" }, "WACC"]] as const) {
    const got = appleWith(values);
    assert.ok(Number.isNaN(got.of("B47")), `${what}: ${got.of("B47")}`);
    assert.match(got.text("B41"), new RegExp(what));
  }
  for (const values of [{ B12: "-0.01" }, { D23: "-0.05" }]) assert.ok(appleWith(values).of("B47") > 0);
  const whole = appleWith({ D28: "10" });
  assert.ok(Number.isFinite(whole.of("B47")));
  assert.match(whole.text("C41"), /above 100 %/);
});

test("Z5 and Z6: the add-on's reason stands beside the lease row; without the add-on an IFRS sheet needs the payments, not the lease debt", () => {
  const why = "Without the interest on leases, so the value is a little too high.";
  const infy = (rows.INFY as InputRow[]).map((row) => (row.key === "lease_payments_share" ? { ...row, value: 1.5775, reason: why } : row));
  assert.equal(dcfCells(dcfSheet({ ...page("INFY", "IFRS"), inputs: infy })).C29!.raw, why);
  const bare = dcfCells(dcfSheet({ ...page("INFY", "IFRS"), inputs: undefined }));
  assert.equal(bare.B61?.raw || undefined, undefined);
  assert.equal(bare.D29?.raw || undefined, undefined);
  assert.match(sheetText(bare, "B41"), /lease payments/);
});

test("S1 and S2: debt is a sum no single line stands for, and only finance leases are lease debt", () => {
  assert.deepEqual([KEYS.B60, KEYS.B61], [[], ["finance_leases"]]);
});

test("S3: with an older sheet of the same title open, the run is bound to the new one", async () => {
  const screen = (id: string) => ({ id, title: "Apple Inc. DCF", kind: "sheet" }) as unknown as Screen;
  const closeOld = showScreen(screen("sheet:1"));
  const found = sheetScreenId("Apple Inc. DCF", standingSheets(), 1000);
  const closeNew = showScreen(screen("sheet:2"));
  assert.equal(await found, "sheet:2");
  closeOld(); closeNew();
});

test("S4: a filed driver corrected in D is that figure in all ten years, as if the sheet had been built with it", () => {
  for (const [row, key] of [["24", "ebitda_margin"], ["25", "depreciation_share"], ["26", "tax_rate"], ["27", "capital_expenditure_share"]] as const) {
    const after = appleWith({ [`D${row}`]: "0.1" }), from = appleWith({}, changed(key, { value: 10 }));
    assert.ok(Math.abs(after.of("B47") - from.of("B47")) < 1e-9, `${key}: ${after.of("B47")} against ${from.of("B47")}`);
    assert.equal(after.of(`M${row}`), 0.1);
  }
  const infy = dcfCells(dcfSheet(page("INFY", "IFRS")));
  assert.equal(typed(infy, { D29: "0.05" })("M29"), 0.05);
});

test("growth above 100 % asks and gives a value; terminal growth above 100 % stops", () => {
  const young = appleWith({ D23: "1.5" });
  assert.ok(young.of("B47") > 0);
  assert.match(young.text("C41"), /Revenue growth/);
  assert.match(appleWith({ B12: "1.5" }).text("B41"), /terminal growth/);
});

test("B10 says whether something was found, looked for in vain, or is not known; no 'Rests on' line while there is no value", () => {
  assert.match(appleWith({}).cells.C10!.raw, /could sell/);
  assert.match(appleWith({}, changed("non_operating", { kind: "taken_as_zero", value: 0 })).cells.C10!.raw, /Looked for in the filing, none found/);
  const unknown = appleWith({}, changed("non_operating", { kind: "missing", value: null }));
  assert.match(unknown.cells.C10!.raw, /Not known/);
  assert.ok(unknown.of("B47") > 0);
  assert.match(appleWith({}).cells.C47!.raw, /^=IF\(\$B\$41<>"","",/);
});

test("the workbook opens on a Summary that follows the other tabs, over five filed years laid in by code", () => {
  const made = { ...page("AAPL", "US GAAP"), history: structuredClone(filed.AAPL) as unknown as FiledHistory };
  const periods = made.history.periods, revenue = made.history.statements.income.rows[0]!;
  revenue.label = "=1+1 Revenue";
  revenue.cells[periods[0]!.key] = { restated: { value: 370000, filed: "2026-10-30" } };
  // Apple's recorded answer ends with its year; a quarter after it adds the last twelve months.
  made.history.periods = [...periods, { key: "ltm", kind: "last_twelve_months", end: "2026-12-26", form: "10-Q", accessionNumber: "q-1" }];
  revenue.values.ltm = 420000;
  const book = dcfSheet(made);
  assert.deepEqual(book.sheets.map((s) => s.name), ["Summary", "DCF", "History", "Business areas", "Sources"]);
  assert.equal(book.activeSheetId, book.sheets[0]!.id);
  const tabs = Object.fromEntries(book.sheets.map((s) => [s.name, s.cells]));
  const history = tabs.History!, held = (ref: string) => sheet(history)(ref);
  const rowOf = (label: string) => Object.entries(history).find(([ref, cell]) => ref.startsWith("A") && cell.raw === label)![0].slice(1);
  // Oldest first, in millions, the last twelve months beside the years; a later filing's figure counts and the first is said; words are never a formula.
  assert.equal(history.B2!.raw, periods[0]!.end);
  assert.deepEqual([history.G2!.raw, history.G6!.raw], ["2026-12-26", "420000"]);
  const sales = rowOf(" =1+1 Revenue");
  assert.equal(history[`B${sales}`]!.raw, "370000");
  assert.match(history[`I${sales}`]!.raw, /first reported as .*taken from the filing of 2026-10-30/);
  // A total is a formula that gives the filed figure; where the restated line no longer adds up to it, the filed figure stands and the note says so.
  const gross = rowOf("Gross profit"), filedGross = made.history.statements.income.rows.find((r) => r.standardConcept === "GrossProfit")!.values;
  assert.match(history[`C${gross}`]!.raw, /^=C\d+-C\d+$/);
  assert.equal(held(`C${gross}`), filedGross[periods[1]!.key]);
  assert.equal(history[`B${gross}`]!.raw, String(filedGross[periods[0]!.key]));
  assert.match(history[`I${gross}`]!.raw, /the lines above give/);
  const read = (ref: string) => sheetText(tabs.Summary!, ref, tabs);
  assert.deepEqual(["F14", "F13"].map(read), [String(revenue.values[periods[4]!.key]), periods[4]!.end.slice(0, 4)]);
  assert.match(read("B11"), /^Needed: /);
  assert.equal(read("C4"), "Not yet: see Still missing");
  // Typed in the calculation, seen on the first page.
  for (const [ref, raw] of Object.entries({ B11: "0.1", B12: "0.025", D28: "0" })) tabs.DCF![ref] = { raw, format: null };
  assert.equal(read("B11"), "Nothing");
  const dcf = (ref: string) => sheet(tabs.DCF!)(ref);
  // The normal case is the calculation above it; weak and strong are empty until rows 17 and 18 are filled.
  assert.ok(Math.abs(dcf("C83") - dcf("B47")) < 1e-9, `${dcf("C83")} ${dcf("B47")}`);
  assert.equal(Number(read("C4")), dcf("C83"));
  assert.equal(read("B4"), "Not filled yet");
  for (const [ref, raw] of Object.entries({ B17: "-0.03", B18: "-0.02", D17: "0.03", D18: "0.02" })) tabs.DCF![ref] = { raw, format: null };
  assert.ok(Number(read("B4")) < Number(read("C4")) && Number(read("C4")) < Number(read("D4")), [read("B4"), read("C4"), read("D4")].join(" "));
  // The weak case is what the calculation gives when its selector shows it.
  tabs.DCF!.B13 = { raw: "1", format: null };
  assert.ok(Math.abs(Number(read("B4")) - dcf("B47")) < 1e-9);
  const low = Number(read("B8")), high = Number(read("B9"));
  assert.ok(low < high);
});

test("Z4: preferred shares have their weight and their own cost in the discount rate, and the cost is asked for only where there are some", () => {
  const parts = { B4: "200", B66: "0.04", B67: "1.2", B68: "0.05", B69: "0", B70: "0.05", D28: "0", B12: "0.025" };
  const rate = (more: Record<string, string>) => {
    const cells = dcfCells(dcfSheet(page("AAPL", "US GAAP")));
    for (const [ref, raw] of Object.entries({ ...parts, ...more })) cells[ref] = { raw, format: null };
    return sheet(cells);
  };
  const none = rate({}), equity = 200 * 14_720.306, debt = none("B71"), tax = none("D26");
  assert.ok(Math.abs(none("B11") - (equity * 0.1 + debt * 0.05 * (1 - tax)) / (equity + debt)) < 1e-12);
  assert.ok(Number.isNaN(rate({ B8: "100000" })("B11")), "no rate while their cost is not known");
  const some = rate({ B8: "100000", B74: "0.06" });
  assert.ok(Math.abs(some("B11") - (equity * 0.1 + debt * 0.05 * (1 - tax) + 100_000 * 0.06) / (equity + debt + 100_000)) < 1e-12, `${some("B11")}`);
});

test("what a case adds to growth is gone by the last year: growth there is the terminal rate in all three", () => {
  const cells = dcfCells(dcfSheet(page("AAPL", "US GAAP")));
  for (const [ref, raw] of Object.entries({ B11: "0.1", B12: "0.025", D28: "0", B17: "-0.03", B18: "0", D17: "0.05", D18: "0" })) cells[ref] = { raw, format: null };
  const of = sheet(cells);
  for (const row of ["30", "76", "78", "80"]) assert.ok(Math.abs(of(`M${row}`) / of(`L${row}`) - 1.025) < 1e-12, `row ${row}: ${of(`M${row}`) / of(`L${row}`) - 1}`);
  assert.ok(of("D76") < of("D78") && of("D78") < of("D80"));
});

test("the middle case stays the calculation above it whatever input changes", () => {
  for (const [name, accounting, changes] of [["AAPL", "US GAAP", { D23: "0.2", D24: "0.3", D25: "0.05", D26: "0.3", D27: "0.04", D28: "0.1", B8: "500", B9: "200", B10: "0", B60: "90000", B14: "5", B11: "0.12" }], ["INFY", "IFRS", { D27: "0.03", D29: "0.05", B8: "0", B60: "100" }]] as const) {
    const base = { B11: "0.1", B12: "0.025", D28: "0" };
    for (const [ref, raw] of Object.entries(changes)) {
      const cells = dcfCells(dcfSheet(page(name, accounting)));
      for (const [at, value] of Object.entries({ ...base, ...(name === "INFY" ? { B8: "0", B60: "0", D27: "0.03" } : {}), [ref]: raw })) cells[at] = { raw: value, format: null };
      const of = sheet(cells);
      assert.ok(Math.abs(of("C83") - of("B47")) < 1e-9, `${name} ${ref}: ${of("C83")} against ${of("B47")}`);
    }
  }
});

// F3: the check reads what the workbook shows.
const bookOf = (cells: Record<string, { raw: string }>, sources: Record<string, { raw: string; format: string | null }> = {}) => ({
  held: (tab: string, ref: string) => (tab === "DCF" ? cells : sources)[ref]?.raw ?? "",
  shown: (tab: string, ref: string) => (tab === "DCF" ? sheetText(cells, ref) : sources[ref]?.raw ?? ""),
});

test("F3: a program says what is still missing, and 'finished' only when the cases stand in order and nothing is typed over the calculation", () => {
  const cells = dcfCells(dcfSheet(page("AAPL", "US GAAP")));
  const say = () => finished(bookOf(cells));
  assert.match(say().missing.join(" "), /cost of capital.*long-run growth.*working capital/);
  for (const [ref, raw] of Object.entries({ B4: "200", B11: "0.1", B12: "0.025", D28: "0", B17: "-0.03", B18: "-0.02", D17: "0.03", D18: "0.02" })) cells[ref] = { raw, format: null };
  assert.deepEqual(say().missing, []);
  assert.deepEqual(say().own, ["B4", "B11", "B12", "B17", "D17", "B18", "D18", "D28"]);
  cells.B17 = { raw: "0.2", format: null };
  assert.match(say().missing.join(" "), /weak case must not be worth more/);
  cells.B17 = { raw: "-0.03", format: null };
  const kept = cells.E30!;
  cells.E30 = { raw: "500000", format: null };
  assert.match(say().missing.join(" "), /where the calculation was: E30/);
  cells.E30 = kept;
  for (const ref of ["B17", "B18", "D17", "D18"]) cells[ref] = { raw: "0", format: null };
  assert.match(say().missing.join(" "), /give the same value/);
  cells.B62 = { raw: "123", format: null };
  cells.C62 = { raw: "Typed by me", format: null };
  assert.ok(say().own.includes("B62"));
  assert.deepEqual(finished(bookOf(cells, { A2: { raw: "B12", format: null }, L2: { raw: "in the sheet", format: null } })).own.includes("B12"), false);
});

test("a company with gaps says which lines and segments are not there; an older add-on's sheet asks to be renewed", () => {
  const made = { ...page("INFY", "IFRS"), history: filed.INFY as unknown as FiledHistory };
  const text = Object.values(dcfSheet(made).sheets[2]!.cells).map((c) => c.raw).join("\n");
  assert.match(text, /long-term debt\n/);
  assert.match(text, /Needed for a value and not filed/);
  assert.match(text, /Financial Services/);
  assert.equal(Object.values(dcfSheet(made).sheets[2]!.cells).some((c) => c.raw.startsWith("=IF(") && c.raw.includes("G")), false);
  const old = dcfSheet(page("AAPL", "US GAAP")).sheets;
  assert.match(old[2]!.cells.A1!.raw, /needs to be renewed/);
  assert.match(old[0]!.cells.B13!.raw, /needs to be renewed/);
  assert.equal(Object.keys(old[2]!.cells).length, 1);
});

test("similar companies stand on their own tab, filed figures and formulas, with the middle of them; the business areas show growth and margin", () => {
  const apple = structuredClone(filed.AAPL) as unknown as FiledHistory, infy = structuredClone(filed.INFY) as unknown as FiledHistory;
  const made = { ...page("AAPL", "US GAAP"), history: apple, similar: [{ ticker: "INFY", history: infy }, { ticker: "AAPL2", history: apple }, { ticker: "NOPE", missing: "No company with that ticker." }] };
  const book = dcfSheet(made);
  assert.deepEqual(book.sheets.map((s) => s.name), ["Summary", "DCF", "History", "Business areas", "Similar companies", "Sources"]);
  const tabs = Object.fromEntries(book.sheets.map((s) => [s.name, s.cells]));
  const similar = tabs["Similar companies"]!, read = (ref: string) => sheetText(similar, ref, tabs);
  const revenue = (of: FiledHistory, back: number) => { const p = of.periods.filter((x) => x.kind === "annual").at(-back)!, row = of.statements.income.rows.find((r) => r.standardConcept === "Revenue")!; return row.cells[p.key]?.restated?.value ?? row.values[p.key]!; };
  assert.equal(similar.H3!.raw, String(revenue(apple, 1)));
  assert.equal(similar.H4!.raw, String(revenue(infy, 1)));
  assert.ok(Math.abs(Number(read("B4")) - (revenue(infy, 1) / revenue(infy, 2) - 1)) < 1e-9);
  assert.equal(similar.B6!.raw, "No company with that ticker.");
  // The middle of the two that have figures; the company itself is not among them.
  assert.ok(Math.abs(Number(read("B8")) - (Number(read("B4")) + Number(read("B5"))) / 2) < 1e-9, `${read("B8")} ${read("B4")} ${read("B5")}`);
  assert.match(similar.H2!.raw, /\(millions\)/);
  assert.equal(similar.A11!.raw, "Amounts are in millions of USD.");
  const other = dcfSheet({ ...made, similar: [{ ticker: "EU", history: { ...infy, currency: "EUR" } }] });
  assert.ok(Object.values(other.sheets.find((s) => s.name === "Similar companies")!.cells).some((c) => /different currencies \(USD, EUR\)/.test(c.raw)));
  // The business areas: a tab of their own after History, over History's figures.
  const areas = tabs["Business areas"]!, at = (words: string) => Number(Object.entries(areas).find(([ref, cell]) => ref.startsWith("A") && cell.raw === words)![0].slice(1));
  const area = apple.segments.revenueBySegment.parts![0]!, [before, last] = apple.periods.filter((x) => x.kind === "annual").slice(-2).map((x) => x.key);
  const top = at(area.name), held = (ref: string) => sheet(areas, tabs)(ref);
  assert.equal(held(`F${top + 1}`), area.values[last!]);
  assert.ok(Math.abs(held(`F${top + 2}`) - (area.values[last!]! / area.values[before!]! - 1)) < 1e-9);
  const kept = apple.segments.profitBySegment.parts?.find((part) => part.name === area.name);
  if (kept) assert.ok(Math.abs(held(`F${top + 3}`) - kept.values[last!]! / area.values[last!]!) < 1e-9);
  assert.deepEqual(dcfSheet({ ...made, similar: [] }).sheets.map((s) => s.name), ["Summary", "DCF", "History", "Business areas", "Sources"]);
});

test("F3: the program's word is given on a valuation LiOS built and on no other tab called DCF", () => {
  const content = dcfSheet(page("AAPL", "US GAAP")), cells = dcfCells(content), shows = (_tab: string, ref: string) => sheetText(cells, ref);
  assert.match(verdictWords(verdict(content, shows)!), /^Not finished: Still empty: .*cost of capital/);
  const own = { ...content, sheets: content.sheets.map((s) => (s.name === "DCF" ? { ...s, cells: { A1: { raw: "My own DCF", format: null } } } : s)) };
  assert.equal(verdict(own, shows), null);
});
