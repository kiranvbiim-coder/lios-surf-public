import { dcfCells } from "./valuationSheet";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dcfSheet, type Financials, type Page, once, harmless } from "./company";

const company = { cik: 1, name: "Acme", tickers: ["ACME"], sic: "3571", sicDescription: null };
const got = (statement: Financials["statement"], end: string, lines: Record<string, number[]>): Financials => ({
  title: statement, company, statement, periodicity: "annual", currency: "USD", scale: "units",
  periods: [{ key: "now", end, accessionNumber: "a" }, { key: "before", end: "2024-12-31", accessionNumber: "b" }],
  rows: Object.entries(lines).map(([standardConcept, [now, before]]) => ({ standardConcept, label: standardConcept, values: { now: now!, before: before ?? null } })),
});

test("the DCF starts from the filed year, in millions; what is not filed or of another year stays needed", () => {
  const page: Page = { company, filings: [], missing: [], notes: [], statements: {
    income: got("income", "2025-12-31", { Revenue: [1_100e6, 1_000e6], OperatingIncomeLoss: [200e6], PretaxIncome: [180e6], IncomeTaxExpenseBenefit: [36e6], WeightedAverageSharesDiluted: [50e6] }),
    balance: got("balance", "2025-12-31", { Cash: [100e6], LongTermDebtNoncurrent: [300e6] }),
    cashflow: got("cashflow", "2023-12-31", { DepreciationAndAmortization: [20e6], CapitalExpenditure: [30e6] }),
  } };
  const cells = dcfCells(dcfSheet(page)), raw = (ref: string) => cells[ref]?.raw || undefined;
  assert.equal(raw("B5"), "50");
  assert.equal(raw("B6"), "1100");
  assert.deepEqual([raw("B60"), raw("B61"), raw("B62"), raw("B63")], ["300", undefined, "100", undefined]);
  assert.match(raw("B7")!, /B60\+B61-B62-B63/);
  // No choice is made for the person: terminal growth and working capital are asked for, WACC is worked out from parts nobody has given yet.
  assert.deepEqual([raw("B12"), raw("D28"), raw("B66")], [undefined, undefined, undefined]);
  assert.match(raw("B11")!, /^=IF\(OR\(B4=""/);
  assert.ok(Math.abs(Number(raw("D23")) - 0.1) < 1e-9);
  assert.equal(raw("D26"), "0.2");
  assert.equal(raw("B4"), undefined);
  // The cash flow is of another year: its ratios are not taken into this one.
  assert.equal(raw("D27"), undefined);
  assert.equal(raw("D24"), undefined);
});

test("no value without every needed figure, and none for a bank", () => {
  const full: Page = { company, filings: [], missing: [], notes: ["Test add-on."], statements: {
    income: got("income", "2025-12-31", { Revenue: [1_100e6, 1_000e6], OperatingIncomeLoss: [200e6], PretaxIncome: [180e6], IncomeTaxExpenseBenefit: [36e6], WeightedAverageSharesDiluted: [50e6] }),
    balance: got("balance", "2025-12-31", { Cash: [100e6], LongTermDebtNoncurrent: [300e6] }),
    cashflow: got("cashflow", "2025-12-31", { DepreciationAndAmortization: [20e6], CapitalExpenditure: [30e6] }),
  } };
  const without: [keyof Page["statements"], string, string][] = [["income", "WeightedAverageSharesDiluted", "B5"], ["income", "Revenue", "B6"], ["balance", "Cash", "B62"], ["income", "OperatingIncomeLoss", "D24"], ["cashflow", "DepreciationAndAmortization", "D25"], ["income", "PretaxIncome", "D26"], ["cashflow", "CapitalExpenditure", "D27"]];
  for (const [from, concept, ref] of without) {
    const less = structuredClone(full);
    less.statements[from]!.rows = less.statements[from]!.rows.filter((r) => r.standardConcept !== concept);
    const cells = dcfCells(dcfSheet(less));
    assert.equal(cells[ref]?.raw || undefined, undefined, concept);
    assert.ok(cells.B41!.raw.includes(ref === "B62" ? `IF(B7=""` : ref.startsWith("B") ? `IF(${ref}=""` : `IF(COUNT(${ref}:M${ref.slice(1)})<10`), concept);
    for (const result of ["B45", "B46", "B47"]) assert.match(cells[result]!.raw, /^=IF\(\$B\$41="",/);
  }
  assert.match(dcfCells(dcfSheet(full)).C3!.raw, /Test add-on/);
  assert.throws(() => dcfSheet({ ...full, company: { ...company, sic: "6022" } }), /bank/);
});

test("the answers' notes are said once, and a field's name is not said at all", () => {
  const ifrs = "The company reports under IFRS.";
  assert.deepEqual(once([`Not found: Debt. Empty values have their reason in emptyReasons. ${ifrs}`, `Not found: CapEx. ${ifrs}`]), ["Not found: Debt.", ifrs, "Not found: CapEx."]);
});

test("what was not found stands in one list", () => {
  assert.deepEqual(once(["Not found in these filings: Inventories, Debt.", "Not found in these filings: Debt, CapEx."]), ["Not found in these filings: Inventories, Debt, CapEx."]);
});

test("a note that names the filing's tags says which line, in plain words", () => {
  assert.deepEqual(once(["Treasury stock: FY 2025 TreasuryStockCommonValue, FY 2024 TreasuryStockValue."]), ["The lines this concerns: Treasury stock."]);
});

test("what changes a figure's meaning is kept, with its words, when the tags go", () => {
  const said = once(["The company files these lines under another name than in the period before, so the figures may not be comparable: Treasury stock: FY 2025 TreasuryStockCommonValue, FY 2024 TreasuryStockValue."]);
  assert.deepEqual(said, ["The company files these lines under another name than in the period before, so the figures may not be comparable (Treasury stock)."]);
  assert.ok(!harmless(said[0]!));
  assert.ok(!harmless("Net income and Equity: of the whole group, the part of minority holders included."));
  assert.ok(!harmless("A warning nobody has written yet."));
  assert.ok(harmless("Not found in these filings: Goodwill."));
});
