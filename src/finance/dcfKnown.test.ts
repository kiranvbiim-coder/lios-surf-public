// A known answer from outside our code (docs/FINANCE.md J-4), run through the sheet's own formulas: Prof. Aswath Damodaran,
// NYU Stern, "Two-Stage FCFF Model: Lockheed Corporation", https://pages.stern.nyu.edu/~adamodar/New_Home_Page/problems/dcfprob.htm
// (read 24 December 2026; numbers not rounded on the way, lios-surf-finance docs/CALC-TOOLS.md section 6b, where the Python
// calculator gives the same). Millions of USD. The case has 5 fast years at a cost of capital of 9.37 % and then a stable firm
// at 9.69 %; the sheet has ten years and one rate, so it is read twice: years 1 to 5 at the first rate, and what follows year 5
// at the second (ten sheet years plus its terminal value are the same sum as a perpetuity from year 6).
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDcfSheet, type DcfSheetInput } from "./valuationSheet";
import { sheet } from "./sheetValue";

/** Enough of a spreadsheet for the model's rows: references, arithmetic, text joining, SUM, IF, OR, LEFT and LEN. */
const given = (value: number): DcfSheetInput<number> => ({ value, origin: { kind: "default" } });

function lockheed(rate: number) {
  const cells = buildDcfSheet({
    symbol: "LMT", currency: "USD", price: given(64), shares: given(62), baseRevenue: given(13_500), netDebt: given(3_200),
    preferred: given(0), minority: given(0), nonOperating: given(0), wacc: given(rate), terminalGrowth: given(0.04),
    startGrowth: given(0.095), ebitdaMargin: given(1_290 / 13_500), daPercent: given(400 / 13_500), taxRate: given(0.4),
    capexPercent: given(450 / 13_500), nwcPercent: given(0.07),
  }).sheets[0]!.cells;
  // What the case says and a person would type over the fade: 9.5 % for five years, then 4 % with spending equal to wear.
  "DEFGHIJKLM".split("").forEach((column, year) => {
    cells[`${column}23`] = { ...cells[`${column}23`]!, raw: year < 5 ? "0.095" : "0.04" };
    if (year >= 5) cells[`${column}27`] = { ...cells[`${column}27`]!, raw: String(400 / 13_500) };
  });
  return sheet(cells);
}

const close = (got: number, wanted: number, within: number, what: string) => assert.ok(Math.abs(got - wanted) <= within, `${what}: ${got}, not ${wanted}`);

test("the sheet's formulas give Damodaran's Lockheed value", () => {
  const fast = lockheed(0.0937), stable = lockheed(0.0969);
  [440.205, 482.024, 527.817, 577.959, 632.866].forEach((flow, year) => close(fast(`${"DEFGH"[year]}38`), flow, 0.001, `cash flow of year ${year + 1}`));
  const first = [..."DEFGH"].reduce((sum, column) => sum + fast(`${column}40`), 0);
  const after = ([..."IJKLM"].reduce((sum, column) => sum + stable(`${column}40`), 0) + stable("B44")) * 1.0969 ** 5;
  close(after, 14_319.209, 0.01, "value at the end of year 5");
  const firm = first + after / 1.0937 ** 5;
  close(firm, 11_167.392, 0.01, "value of the firm");
  close((firm - 3_200) / 62, 128.5063, 0.0005, "value of one share");
});

// Reviewer's I7: the calculator (lios-surf-finance, `dcf_sensitivity`) and the sheet are two programs. For Apple's figures as filed
// for fiscal 2026 it gave 206.54943944026004 from the sheet's ten cash flows at 10 % and 2.5 % (run on 24 December 2026).
test("the sheet and the calculator give one value for the same inputs", () => {
  const given = (value: number) => ({ value, origin: { kind: "default" as const } });
  const cells = buildDcfSheet({ symbol: "AAPL", currency: "USD", price: given(0), shares: given(14720.306), baseRevenue: given(478834), netDebt: given(21392), preferred: given(0), minority: given(0), nonOperating: given(0), wacc: given(0.1), terminalGrowth: given(0.025), startGrowth: given(0.1505979656911629), ebitdaMargin: given(0.3581324634424456), daPercent: given(0.028032679383669497), taxRate: given(0.169947939235228), capexPercent: given(0.01888128244861476), nwcPercent: given(0) }).sheets[0]!.cells;
  close(sheet(cells)("B47"), 206.54943944026004, 1e-9, "value per share");
});

test("the table is centred on the sheet's own rates: its middle is the value per share, at 14 % too", () => {
  const given = (value: number) => ({ value, origin: { kind: "default" as const } });
  const cells = buildDcfSheet({ symbol: "X", currency: "INR", price: given(0), shares: given(100), baseRevenue: given(1000), netDebt: given(50), preferred: given(0), minority: given(0), nonOperating: given(0), wacc: given(0.14), terminalGrowth: given(0.05), startGrowth: given(0.12), ebitdaMargin: given(0.25), daPercent: given(0.03), taxRate: given(0.25), capexPercent: given(0.04), nwcPercent: given(0.1) }).sheets[0]!.cells;
  const of = sheet(cells);
  assert.ok(of("B47") > 0);
  close(of("D54"), of("B47"), 1e-9, "middle of the table");
  assert.equal(of("D51"), 0.14);
  assert.equal(of("A54"), 0.05);
});

test("a sheet built before terminal growth is known fades once it is typed; a rate written as 4.25 stops the value", () => {
  const given = (value: number) => ({ value, origin: { kind: "default" as const } });
  const inputs = { symbol: "X", currency: "USD", price: given(0), shares: given(100), baseRevenue: given(1000), netDebt: given(50), preferred: given(0), minority: given(0), nonOperating: given(0), wacc: given(0.1), startGrowth: given(0.15), ebitdaMargin: given(0.25), daPercent: given(0.03), taxRate: given(0.25), capexPercent: given(0.04), nwcPercent: given(0.1) };
  const built = buildDcfSheet({ ...inputs, terminalGrowth: given(0.03) }).sheets[0]!.cells;
  const later = buildDcfSheet({ ...inputs, terminalGrowth: { value: null, origin: { kind: "needed" } } }).sheets[0]!.cells;
  assert.equal(later.B12?.raw || undefined, undefined);
  later.B12 = { raw: "0.03", format: null };
  close(sheet(later)("B47"), sheet(built)("B47"), 1e-9, "typed afterwards");
  close(sheet(later)("M23"), 0.03, 1e-12, "the last year grows at the terminal rate");
  built.B11 = { raw: "4.25", format: null };
  assert.ok(Number.isNaN(sheet(built)("B47")), "words stand where the value was");
});
