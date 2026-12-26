// Carried over from LIOS-BETA src/shared/valuationSheet.ts (ours): the DCF as one live sheet, every model value a formula over editable
// cells. Changed: the sheet type is Office's, a figure from a web page and the reverse-DCF tab (needs an engine) are left out.
import { COLUMNS, SOURCES } from "../office/sheet/sources";
import type { SpreadsheetContent, SpreadsheetCell as Cell } from "../office/sheet/model";


export const DCF_SHEET_ID = "dcf";
/** The cells of the DCF tab, wherever it stands among the tabs. */
export const dcfCells = (content: SpreadsheetContent) => content.sheets.find((s) => s.id === DCF_SHEET_ID)!.cells;
export const DCF_YEARS = 10;
/** Year 1..10 live in columns D..M; column C is year 0. */
export const DCF_YEAR_COLUMNS = ["D", "E", "F", "G", "H", "I", "J", "K", "L", "M"] as const;

/** Fixed addresses the backend verifier and the agent read; rows stay stable even when users add rows below FCF. */
export const DCF_CELLS = {
  currency: "B3", price: "B4", shares: "B5", baseRevenue: "B6", netDebt: "B7", preferred: "B8", minority: "B9", nonOperating: "B10",
  wacc: "B11", terminalGrowth: "B12", scenario: "B13",
  selectedGrowthDelta: "B19", selectedMarginDelta: "B20",
  yearRow: 22, growthRow: 23, marginRow: 24, daRow: 25, taxRow: 26, capexRow: 27, nwcRow: 28,
  revenueRow: 30, ebitdaRow: 31, daValueRow: 32, ebitRow: 33, nopatRow: 34, capexValueRow: 35, nwcValueRow: 36, otherRow: 37, fcfRow: 38, discountRow: 39, pvRow: 40,
  pvExplicit: "B42", terminalValue: "B43", pvTerminal: "B44", enterpriseValue: "B45", equityValue: "B46", valuePerShare: "B47", upside: "B48", terminalShare: "B49",
} as const;

export type InputOrigin = { kind: "observed"; provider: string; asOf: string } | { kind: "default" } | { kind: "needed" };
export interface DcfSheetInput<T> { value: T | null; origin: InputOrigin }
export interface DcfSheetInputs {
  symbol: string;
  currency: string;
  /** What the answers asked to be read beside their numbers. */
  note?: string;
  price: DcfSheetInput<number>;
  /** Millions of shares. */
  shares: DcfSheetInput<number>;
  /** Millions of the reporting currency. */
  baseRevenue: DcfSheetInput<number>;
  netDebt: DcfSheetInput<number>;
  preferred: DcfSheetInput<number>;
  /** Given, net debt is a formula over these lines (B60 to B63). `leasesWhy` says which leases count and why. */
  debtParts?: { debt: DcfSheetInput<number>; leases: DcfSheetInput<number>; leasesWhy: string; cash: DcfSheetInput<number>; shortTerm: DcfSheetInput<number> };
  minority: DcfSheetInput<number>;
  nonOperating: DcfSheetInput<number>;
  wacc: DcfSheetInput<number>;
  terminalGrowth: DcfSheetInput<number>;
  /** Year-1 revenue growth (decimal); the template fades it linearly to terminal growth by year 10. */
  startGrowth: DcfSheetInput<number>;
  ebitdaMargin: DcfSheetInput<number>;
  daPercent: DcfSheetInput<number>;
  taxRate: DcfSheetInput<number>;
  /** Year-1 capex (decimal of revenue). */
  capexPercent: DcfSheetInput<number>;
  /** Year-10 capex; the template fades linearly from year 1 to it (absent: capex stays flat). */
  capexTerminalPercent?: DcfSheetInput<number>;
  nwcPercent: DcfSheetInput<number>;
  /** IFRS only: the year's lease payments as a share of revenue. They come off the cash flow, and the lease debt is then not counted. */
  leaseShare?: DcfSheetInput<number>;
  /** Parts of the discount rate the add-on already has, by cell. */
  waccParts?: Partial<Record<"B66" | "B67" | "B68" | "B69" | "B70", DcfSheetInput<number>>>;
  /** Why non-operating assets stand in the value, said beside them. */
  nonOperatingWhy?: string;
  /** What the add-on says about the lease payments, such as that their interest is missing. */
  leaseWhy?: string;
  /** The add-on's own net debt, to hold rows 60 to 63 against. */
  netDebtSaid?: number;
}

const PCT = "0.0%";
const MONEY = "#,##0.0";
const BOLD = { bold: true } as const;

export function originLabel(origin: InputOrigin): string {
  if (origin.kind === "observed") return `${origin.provider} · as of ${origin.asOf}`;
  if (origin.kind === "default") return "A guess by LiOS · edit";
  return "Needed — type a value";
}

function number(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "" : String(value);
}

/** Builds the DCF Sheet. Pure: same inputs, same workbook. */
export function buildDcfSheet(inputs: DcfSheetInputs): SpreadsheetContent {
  const cells: Record<string, Cell> = {};
  const put = (ref: string, raw: string, format: string | null = null, extra: Partial<Cell> = {}) => { cells[ref] = { raw, format, ...extra }; };
  const input = (row: number, label: string, field: DcfSheetInput<number>, format: string | null) => {
    put(`A${row}`, label);
    // A needed input is left truly empty (Excel/Univer treat it as 0, not text) and its source cell is highlighted.
    if (field.value !== null) put(`B${row}`, number(field.value), format);
    else if (format === PCT) put(`B${row}`, "", PCT);
    // No share price comes by key yet: typing it is the normal way, not something that went missing.
    const from = row === 4 && field.origin.kind === "needed" ? "Type the price" : originLabel(field.origin);
    put(`C${row}`, field.origin.kind === "default" ? `=IF(B${row}=${number(field.value)},"${field.value === 0 ? "Taken as 0" : "A method of LiOS"} · edit","Changed")` : field.origin.kind === "needed" ? `=IF(B${row}="","${from}","Filled in")` : from, null, field.origin.kind === "needed" ? { style: { bold: true } } : {});
  };

  put("A1", `${inputs.symbol} · DCF (FCFF, millions ${inputs.currency})`, null, { style: BOLD });
  put("A3", "Currency"); put("B3", inputs.currency); put("C3", inputs.note ? `Source. Note: ${inputs.note}` : "Source");
  input(4, "Share price", inputs.price, "#,##0.00");
  input(5, "Diluted shares (m)", inputs.shares, MONEY);
  input(6, "Revenue, last fiscal year", inputs.baseRevenue, MONEY);
  input(7, "Net debt", inputs.netDebt, MONEY);
  input(8, "Preferred equity", inputs.preferred, MONEY);
  input(9, "Minority interest", inputs.minority, MONEY);
  input(10, "Non-operating assets", inputs.nonOperating, MONEY);
  if (inputs.nonOperatingWhy) put("C10", inputs.nonOperating.origin.kind === "observed" ? `${originLabel(inputs.nonOperating.origin)}. ${inputs.nonOperatingWhy}` : inputs.nonOperatingWhy);
  input(11, "WACC", inputs.wacc, PCT);
  input(12, "Terminal growth", inputs.terminalGrowth, PCT);
  put("A13", "Scenario (1 bear · 2 base · 3 bull)"); put("B13", "2"); put("C13", "Choose 1, 2 or 3; 1 and 3 need the changes below");

  put("A16", "Scenario adjustments", null, { style: BOLD }); put("B16", "Bear"); put("C16", "Base"); put("D16", "Bull");
  // Bear and bull are choices about this company: empty until the person, or the AI with its reason, fills them.
  put("A14", "Years until growth reaches terminal growth"); put("B14", "9"); put("C14", "A method: growth moves there in equal steps · edit");
  put("A17", "Revenue growth Δ"); put("C17", "0", PCT);
  put("A18", "EBITDA margin Δ"); put("C18", "0", PCT);
  put("A19", "Selected growth Δ"); put("B19", "=IF($B$13=1,B17,IF($B$13=3,D17,C17))", PCT);
  put("A20", "Selected margin Δ"); put("B20", "=IF($B$13=1,B18,IF($B$13=3,D18,C18))", PCT);

  const r = DCF_CELLS;
  put(`A${r.yearRow}`, "Year", null, { style: BOLD }); put(`C${r.yearRow}`, "0");
  DCF_YEAR_COLUMNS.forEach((column, index) => put(`${column}${r.yearRow}`, String(index + 1), null, { style: BOLD }));

  /** Years 2 to 10 always follow the first year, filed or typed, so that a figure corrected in D is the figure everywhere; one later year can still be
   *  typed over. `later` is how a year follows, for growth and a CapEx that moves. */
  const driver = (row: number, label: string, field: DcfSheetInput<number>, later: (index: number) => string = () => `=IF($D$${row}="","",$D$${row})`) => {
    put(`A${row}`, label);
    // Only last year is filed; that it goes on is our assumption, and said so.
    put(`B${row}`, field.origin.kind === "observed" ? "Last year's, carried on" : field.origin.kind === "needed" ? `=IF(D${row}="","Needed: type it in D${row}","Filled in at D${row}")` : originLabel(field.origin));
    DCF_YEAR_COLUMNS.forEach((column, index) => {
      if (index > 0) put(`${column}${row}`, later(index), PCT);
      else put(`${column}${row}`, number(field.value), PCT);
    });
  };
  driver(r.growthRow, "Revenue growth", inputs.startGrowth, index => `=IF($D$${r.growthRow}="","",IF($B$12="",$D$${r.growthRow},$D$${r.growthRow}+($B$12-$D$${r.growthRow})*IF(${index}<$B$14,${index}/$B$14,1)))`);
  driver(r.marginRow, "EBITDA margin", inputs.ebitdaMargin);
  driver(r.daRow, "D&A % of revenue", inputs.daPercent);
  driver(r.taxRow, "Tax rate", inputs.taxRate);
  const capexStart = inputs.capexPercent.value, capexEnd = inputs.capexTerminalPercent?.value ?? null;
  const moves = capexStart !== null && capexEnd !== null && capexEnd !== capexStart;
  driver(r.capexRow, "CapEx % of revenue", inputs.capexPercent, moves ? index => `=IF($D$${r.capexRow}="","",$D$${r.capexRow}+(${capexEnd}-$D$${r.capexRow})*${index}/${DCF_YEARS - 1})` : undefined);
  if (moves) {
    put(`B${r.capexRow}`, `${originLabel(inputs.capexPercent.origin)} → ${(capexEnd * 100).toFixed(1)}% by year ${DCF_YEARS} (${inputs.capexTerminalPercent!.origin.kind === "default" ? "assumption: maintenance = D&A · edit" : originLabel(inputs.capexTerminalPercent!.origin)})`);
  }
  driver(r.nwcRow, "NWC investment % of revenue increase", inputs.nwcPercent);
  const leases = inputs.leaseShare;
  if (leases) driver(29, "Lease payments % of revenue", leases);
  if (leases && inputs.leaseWhy) put("C29", inputs.leaseWhy);

  // What a case adds to growth is full in year 1 and gone when growth has reached the terminal rate: it must not be carried on for ever.
  const fades = (column: string) => { const index = DCF_YEAR_COLUMNS.indexOf(column as (typeof DCF_YEAR_COLUMNS)[number]); return `IF(${index}<$B$14,1-${index}/$B$14,0)`; };

  const rows: Array<[number, string, (column: string, previous: string) => string]> = [
    [r.revenueRow, "Revenue", (c, p) => `=${p}${r.revenueRow}*(1+${c}${r.growthRow}+$B$19*${fades(c)})`],
    [r.ebitdaRow, "EBITDA", c => `=${c}${r.revenueRow}*(${c}${r.marginRow}+$B$20)`],
    [r.daValueRow, "D&A", c => `=${c}${r.revenueRow}*${c}${r.daRow}`],
    [r.ebitRow, "EBIT", c => `=${c}${r.ebitdaRow}-${c}${r.daValueRow}`],
    [r.nopatRow, "NOPAT", c => `=${c}${r.ebitRow}*(1-${c}${r.taxRow})`],
    [r.capexValueRow, "CapEx", c => `=IF(${c}${r.capexRow}="","",${c}${r.revenueRow}*${c}${r.capexRow})`],
    // ΔNWC = NWC % × the year's revenue increase (the LiOS DCF engine's convention, so grids and the Sheet agree).
    [r.nwcValueRow, "Change in NWC", (c, p) => `=IF(${c}${r.nwcRow}="","",(${c}${r.revenueRow}-${p}${r.revenueRow})*${c}${r.nwcRow})`],
    leases ? [r.otherRow, "Lease payments, taken off", (c: string) => `=IF(${c}29="","",-${c}${r.revenueRow}*${c}29)`] : [r.otherRow, "Other adjustments (add rows above as needed)", () => "0"],
    // Nothing is called a cash flow while a figure it is made of is empty.
    [r.fcfRow, "Free cash flow", c => `=IF(OR($D$24="",$D$25="",$D$26="",$D$27="",$D$28=""${leases ? `,$D$29=""` : ""}),"",${c}${r.nopatRow}+${c}${r.daValueRow}-${c}${r.capexValueRow}-${c}${r.nwcValueRow}+${c}${r.otherRow})`],
    [r.discountRow, "Discount factor", c => `=IF($B$11="","",1/(1+$B$11)^${c}${r.yearRow})`],
    [r.pvRow, "PV of free cash flow", c => `=IF(OR(${c}${r.fcfRow}="",${c}${r.discountRow}=""),"",${c}${r.fcfRow}*${c}${r.discountRow})`],
  ];
  put(`C${r.revenueRow}`, "=B6", MONEY);
  for (const [row, label, formula] of rows) {
    put(`A${row}`, label, null, row === r.fcfRow ? { style: BOLD } : {});
    DCF_YEAR_COLUMNS.forEach((column, index) => put(`${column}${row}`, formula(column, index === 0 ? "C" : DCF_YEAR_COLUMNS[index - 1]!), row === r.discountRow ? "0.0000" : MONEY));
  }

  const last = DCF_YEAR_COLUMNS[DCF_YEARS - 1];
  // No value while a needed figure is empty (an empty cell would count as 0 in the formulas above; a typed 0 is a figure),
  // or while the sum has no meaning.
  put(`B${r.nwcValueRow}`, `=IF(AND($D$${r.nwcRow}<>"",$D$${r.nwcRow}=0),"Taken as 0, not from the filings","")`);
  const single: [string, string][] = [["B5", "shares"], ["B6", "revenue"], ["B7", "net debt"], ["B8", "preferred shares"], ["B9", "minority interest"], ["B11", "WACC"], ["B12", "terminal growth"], ["B14", "years to terminal growth"]];
  const yearly: [number, string][] = [[r.growthRow, "revenue growth"], [r.marginRow, "EBITDA margin"], [r.daRow, "D&A"], [r.taxRow, "tax rate"], [r.capexRow, "CapEx"], [r.nwcRow, "working capital"]];
  // Every year counts: one emptied in the middle is as missing as the first.
  const missing = [
    ...single.map(([ref, what]) => `IF(${ref}="","${what}, ","")`),
    ...yearly.map(([row, what]) => `IF(COUNT(D${row}:${last}${row})<${DCF_YEARS},"${what}, ","")`),
    // B7 is empty while one of its lines is; the line is named, unless the person typed their own net debt.
    ...(inputs.debtParts ? [`IF(AND($B$63="",$B$7=""),"short-term investments, ","")`] : []),
    ...(leases ? [`IF(COUNT(D29:${last}29)<${DCF_YEARS},"lease payments, ","")`] : []),
    `IF(AND($B$13=1,OR(B17="",B18="")),"bear changes, ","")`,
    `IF(AND($B$13=3,OR(D17="",D18="")),"bull changes, ","")`,
  ].join("&");
  put("A41", `=IF($B$41="","","Before there is a value")`, null, { style: BOLD });
  // A rate typed as a whole number, or below nothing where that has no meaning, gives no value and is named. Growth may be below 0, and so may a
  // margin in a year of loss.
  const rates: [string, string, boolean][] = [["$B$11", "WACC", true], ["$B$12", "terminal growth", false], ["$B$66", "riskless rate", true], ["$B$68", "equity risk premium", true], ["$B$69", "country risk premium", true], ["$B$70", "cost of debt", true], ["$B$74", "cost of preferred shares", true]];
  const years = (row: number) => `$D$${row}:$${last}$${row}`;
  rates.push([years(r.marginRow), "EBITDA margin", false], [years(r.daRow), "D&A", true], [years(r.taxRow), "tax rate", true], [years(r.capexRow), "CapEx", true]);
  if (leases) rates.push([years(29), "lease payments", true]);
  const above = rates.map(([at, what]) => `IF(MAX(${at})>1,"${what}, ","")`).join("&");
  const below = rates.filter(([, , never]) => never).map(([at, what]) => `IF(MIN(${at})<0,"${what}, ","")`).join("&");
  const named = (list: string) => `LEFT(${list},LEN(${list})-2)`;
  put("B41", `=IF((${missing})<>"","Needed: "&${named(missing)},IF((${above})<>"","Above 100 %: "&${named(above)}&". 4.25 percent is written 4.25% or 0.0425",IF((${below})<>"","Below 0: "&${named(below)},IF($B$11<=$B$12,"WACC must be above terminal growth",""))))`, null, { style: BOLD });
  // What can be so in truth is asked, not stopped: working capital above the new revenue, and a company that more than doubles in a year.
  const asked = `IF(MAX(${years(r.nwcRow)})>1,"Working capital is above 100 % of the new revenue. ","")&IF(MAX(${years(r.growthRow)})>1,"Revenue growth is above 100 % a year. ","")`;
  put("C41", `=IF((${asked})="","",${asked}&"It can be so; check it was not typed as a whole number")`);
  const guarded = (formula: string) => `=IF($B$41="",${formula},$B$41)`;
  const output = (ref: string, label: string, formula: string, format: string, bold = false) => { put(`A${ref.slice(1)}`, label, null, bold ? { style: BOLD } : {}); put(ref, formula, format, bold ? { style: BOLD } : {}); };
  output(r.pvExplicit, "PV of explicit free cash flow", `=IF($B$41="",SUM(D${r.pvRow}:${last}${r.pvRow}),"")`, MONEY);
  output(r.terminalValue, "Terminal value (Gordon)", `=IF($B$41="",${last}${r.fcfRow}*(1+$B$12)/($B$11-$B$12),"")`, MONEY);
  output(r.pvTerminal, "PV of terminal value", `=IF($B$41="",${r.terminalValue}/(1+$B$11)^${last}${r.yearRow},"")`, MONEY);
  output(r.enterpriseValue, "Enterprise value", guarded(`${r.pvExplicit}+${r.pvTerminal}`), MONEY, true);
  output(r.equityValue, "Equity value", guarded(`${r.enterpriseValue}-B7-B8-B9+B10`), MONEY, true);
  output(r.valuePerShare, "Value per share", guarded(`IF(B5>0,${r.equityValue}/B5,"")`), "#,##0.00", true);
  output(r.upside, "Upside vs share price", `=IF($B$41<>"","",IF(AND(B4>0,B5>0),${r.valuePerShare}/B4-1,""))`, PCT);
  output(r.terminalShare, "Terminal value share of EV", `=IF($B$41<>"","",IF(${r.enterpriseValue}<>0,${r.pvTerminal}/${r.enterpriseValue},""))`, PCT);

  put("C46", `=IF(B10="","Assets beside the business are not known: none are added","")`);

  // How much hangs on the two guesses, beside the result.
  // Centred on the sheet's own two rates, so the value it shows always stands in the table (the middle cell).
  put("A50", "Value per share hangs much on WACC and terminal growth (cash flows as above):", null, { style: BOLD });
  put("A51", "Terminal growth ↓  ·  WACC →");
  const columns = ["B", "C", "D", "E", "F"];
  columns.forEach((column, index) => put(`${column}51`, `=IF($B$11="","",$B$11+${(index - 2) / 100})`, PCT, { style: BOLD }));
  [-1, -0.5, 0, 0.5, 1].forEach((step, index) => {
    const row = 52 + index;
    put(`A${row}`, `=IF($B$12="","",$B$12+${step / 100})`, PCT, { style: BOLD });
    for (const column of columns) put(`${column}${row}`, `=IF($B$41<>"","",IF(${column}$51<=$A${row},"no value",(NPV(${column}$51,$D$${r.fcfRow}:$${last}$${r.fcfRow})+$${last}$${r.fcfRow}*(1+$A${row})/(${column}$51-$A${row})/(1+${column}$51)^${DCF_YEARS}-$B$7-$B$8-$B$9+$B$10)/$B$5))`, "#,##0.00");
  });

  const fillIn = (row: number, label: string, note: string, field?: DcfSheetInput<number>, format: string | null = MONEY) => {
    put(`A${row}`, label);
    if (field && field.value !== null) put(`B${row}`, number(field.value), format);
    else if (format === PCT) put(`B${row}`, "", PCT);
    put(`C${row}`, field?.origin.kind === "observed" ? originLabel(field.origin) : note.startsWith("Needed") ? `=IF(B${row}="","${note}","Filled in")` : note);
  };
  const parts = inputs.debtParts;
  if (parts) {
    put("A59", "Net debt, from its lines", null, { style: BOLD });
    fillIn(60, "Debt", "Needed — type a value", parts.debt);
    fillIn(61, "Lease liabilities counted", parts.leasesWhy, parts.leases);
    if (parts.leases.origin.kind === "observed") put("C61", `${originLabel(parts.leases.origin)}. ${parts.leasesWhy}`);
    fillIn(62, "Cash", "Needed — type a value", parts.cash);
    fillIn(63, "Short-term investments", parts.shortTerm.origin.kind === "default" ? "Not in the balance sheet, taken as 0" : "Needed — type a value", parts.shortTerm);
    put("B7", `=IF(OR(B60="",B61="",B62="",B63=""),"",B60+B61-B62-B63)`, MONEY);
    const what = "Debt and leases less cash and investments (rows 60 to 63), or type your own", said = inputs.netDebtSaid;
    put("C7", said === undefined ? what : `=IF(OR(B7="",ABS(B7-${said})<0.5),"${what}","The add-on's net debt is ${said}: check rows 60 to 63")`);
  }
  if (inputs.wacc.value === null) {
    put("A65", "WACC from its parts", null, { style: BOLD });
    fillIn(66, "Riskless rate", "Needed — a government bond yield in the sheet's currency", inputs.waccParts?.B66, PCT);
    fillIn(67, "Beta", "Needed", inputs.waccParts?.B67, "0.00");
    fillIn(68, "Equity risk premium", "Needed — without the country's part, that is row 69", inputs.waccParts?.B68, PCT);
    fillIn(69, "Country risk premium", "Needed — 0 where there is none, with the reason", inputs.waccParts?.B69, PCT);
    fillIn(70, "Cost of debt before tax", "Needed", inputs.waccParts?.B70, PCT);
    fillIn(71, "Debt for the weights", "Debt and leases", undefined);
    put("B71", parts ? `=IF(OR(B60="",B61=""),"",B60+B61)` : "", MONEY);
    // Preferred shares are money in the business like debt and equity, at their own cost: it is asked for only where there are some.
    put("A74", "Cost of preferred shares");
    put("C74", `=IF(AND(B8>0,B74=""),"Needed — the yield on the preferred shares","")`, null, { style: BOLD });
    const all = "(B4*B5+B71+B8)";
    put("B11", `=IF(OR(B4="",B5="",B8="",B66="",B67="",B68="",B69="",B70="",B71="",$D$26="",AND(B8>0,B74="")),"",B4*B5/${all}*(B66+B67*B68+B69)+B71/${all}*B70*(1-$D$26)+IF(B8>0,B8/${all}*B74,0))`, PCT);
    put("C11", "Worked out from rows 66 to 74 and the share price, or type your own");
  }
  // A company that only replaces its equipment does not grow: said where the terminal growth says it does.
  put("A73", "Spending on equipment in the last year, times depreciation");
  put("B73", `=IF(OR(${last}${r.daValueRow}="",${last}${r.capexValueRow}="",${last}${r.daValueRow}=0),"",${last}${r.capexValueRow}/${last}${r.daValueRow})`, "0.00");
  put("C73", `=IF(B73="","",IF(B73>=1,"At least what wears out",IF($B$12="","Below 1: less than it wears out",IF($B$12>0,"Below 1: less than it wears out, yet it grows. Check CapEx.","Below 1: less than it wears out"))))`, null, { style: BOLD });
  // The three cases side by side, whatever B13 shows: weak and strong move growth and margin by their rows 17 and 18, and are empty until those are
  // filled. Choices about this company, never LiOS's own.
  put("A75", "The three cases (rows 17 and 18 move growth and margin)", null, { style: BOLD });
  ([["weak", "B", 76], ["middle", "C", 78], ["strong", "D", 80]] as const).forEach(([name, at, row]) => {
    const growth = `$${at}$17`, margin = `$${at}$18`, flow = row + 1;
    put(`A${row}`, `Revenue, ${name} case`); put(`A${flow}`, `Free cash flow, ${name} case`); put(`C${row}`, "=B6", MONEY);
    DCF_YEAR_COLUMNS.forEach((c, index) => {
      const p = index === 0 ? "C" : DCF_YEAR_COLUMNS[index - 1]!, rev = `${c}${row}`, was = `${p}${row}`;
      put(rev, `=IF(OR($B$41<>"",${growth}="",${margin}=""),"",${was}*(1+${c}${r.growthRow}+${growth}*${fades(c)}))`, MONEY);
      put(`${c}${flow}`, `=IF(${rev}="","",${rev}*(${c}${r.marginRow}+${margin}-${c}${r.daRow})*(1-${c}${r.taxRow})+${rev}*${c}${r.daRow}-${rev}*${c}${r.capexRow}-(${rev}-${was})*${c}${r.nwcRow}${leases ? `-${rev}*${c}29` : ""})`, MONEY);
    });
    put(`${at}83`, `=IF(${last}${flow}="","",(NPV($B$11,D${flow}:${last}${flow})+${last}${flow}*(1+$B$12)/($B$11-$B$12)/(1+$B$11)^${DCF_YEARS}-$B$7-$B$8-$B$9+$B$10)/$B$5)`, "#,##0.00");
  });
  put("A82", "Value per share in the weak, middle and strong case", null, { style: BOLD }); put("B82", "Weak"); put("C82", "Middle"); put("D82", "Strong");

  // Beside the value, always: how much of it rests on choices and on the web.
  // Counted: only what stands in the sheet now. The growth fade is one assumption of LiOS's own method.
  const stands = (kind: string) => `COUNTIFS(Sources!$B$2:$B$200,"${kind}",Sources!$L$2:$L$200,"in the sheet")`;
  put("C47", `=IF($B$41<>"","","Rests on "&(${stands("assumed")}+1)&" assumed, "&${stands("web")}&" web and "&(COUNTIF(Sources!$L$2:$L$200,"in the sheet")-${stands("assumed")}-${stands("web")})&" unchecked numbers")`, null, { style: BOLD });

  return {
    kind: "spreadsheet",
    sheets: [
      { id: DCF_SHEET_ID, name: "DCF", cells, names: {}, rowCount: 90, columnCount: 14, columnWidths: { A: 34, B: 24, C: 24 }, frozen: { rows: 0, columns: 1 } },
      // The tab that makes this a valuation sheet: the AI writes no number here without its source (office/sheet/sources.ts).
      { id: "lios-sources", name: SOURCES, cells: Object.fromEntries(COLUMNS.map((label, i) => [`${String.fromCharCode(65 + i)}1`, { raw: label, format: null, style: BOLD }])), names: {}, rowCount: 200, columnCount: COLUMNS.length },
    ],
    activeSheetId: DCF_SHEET_ID,
    calculationMode: "automatic",
  };
}
