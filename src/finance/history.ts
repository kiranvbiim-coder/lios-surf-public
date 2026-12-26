// The valuation workbook's first two tabs (finance plan, F2): the filed years, laid in by code as they were filed, and one page that stands alone.
// No number here is the AI's or ours: History holds the filings' figures in millions, Summary only points at other tabs.
import type { SpreadsheetContent } from "../office/sheet/model";
import { plainWords } from "../office/sheet/sources";
import type { Page } from "./company";
import { DCF_SHEET_ID } from "./valuationSheet";

type Tab = SpreadsheetContent["sheets"][number];
type Cells = Tab["cells"];

const BOLD = { bold: true } as const;
const MONEY = "#,##0.0", PCT = "0.0%";
const AREA_TABLES = ["Revenue by segment", "Profit by segment", "Revenue by region"];
/** Five filed years stand in B to F, oldest first; the last twelve months, where there are quarterly reports, in G. */
const COLUMNS = ["B", "C", "D", "E", "F"] as const;
const STATEMENTS = [["income", "Income statement"], ["balance", "Balance sheet"], ["cashflow", "Cash flows"]] as const;
type Sheet = (typeof STATEMENTS)[number][0];
export const RENEW = "LiOS Finance needs to be renewed: it cannot give the filed history in one answer yet.";

/** The add-on's filed history in one answer (`sec_financials` with statement "all"), as far as the sheet uses it. Money and shares in millions. */
export interface FiledHistory {
  company?: { name?: string };
  currency: string;
  periods: { key: string; kind: "annual" | "last_twelve_months"; end: string; form: string; accessionNumber: string }[];
  statements: Record<Sheet, { rows: HistoryRow[] }>;
  /** What each filed total is made of: the sheet writes its formulas from this. */
  sums: { statement: Sheet; total: string; parts: { key: string; sign: number }[] }[];
  segments: Record<"revenueBySegment" | "profitBySegment" | "revenueByRegion", { reason?: string; care?: string; parts?: Line[]; rest?: Line }>;
  /** Needed by a valuation and not filed under a standard name. */
  gaps: { label: string; reason: string; ends: string[] }[];
}
interface Line { name: string; values: Record<string, number | null> }
interface HistoryRow {
  standardConcept: string; label: string; unit: string; subtotal: boolean; values: Record<string, number | null>; calculated?: string; reason?: string; care?: string;
  cells: Record<string, { calculated?: string; reason?: string; care?: string; restated?: { value: number; filed: string } }>;
}

const put = (cells: Cells, ref: string, raw: string, format: string | null = null, bold = false) => { cells[ref] = { raw, format, ...(bold ? { style: BOLD } : {}) }; };

/** The History tab, and where each line stands in it, by the filing's standard name. */
export function historySheet(page: Page): { tab: Tab; rowOf: (line: string) => number | null; years: number; areas: string[] } {
  const cells: Cells = {}, rows = new Map<string, number>(), got = page.history;
  const rowOf = (line: string) => rows.get(line) ?? null;
  const tab = (rowCount: number): Tab => ({ id: "lios-history", name: "History", cells, names: {}, rowCount, columnCount: 9, columnWidths: { A: 44, B: 22, C: 22, D: 22, E: 22, F: 22, G: 22, H: 18, I: 60 }, frozen: { rows: 2, columns: 1 } });
  if (!got) { put(cells, "A1", plainWords(page.historyMissing ?? RENEW), null, true); return { tab: tab(40), rowOf, years: 0, areas: [] }; }
  const annual = got.periods.filter((p) => p.kind === "annual").slice(-COLUMNS.length), twelve = got.periods.find((p) => p.kind === "last_twelve_months");
  const columns = annual.map((p, i) => ({ ...p, c: COLUMNS[i] as string }));
  const all = twelve ? [...columns, { ...twelve, c: "G" }] : columns;
  put(cells, "A1", plainWords(`${page.company.name}: the last ${annual.length} years, as filed (millions ${got.currency})${annual.length < COLUMNS.length ? `. The filings read hold only ${annual.length}` : ""}`), null, true);
  put(cells, "A2", "Year to", null, true); put(cells, "H2", "Unit", null, true); put(cells, "I2", "Note", null, true);
  put(cells, "A3", "Filing");
  for (const p of all) { put(cells, `${p.c}2`, p.end, null, true); put(cells, `${p.c}3`, plainWords(`${p.kind === "annual" ? "" : "Last 12 months, "}${p.form} ${p.accessionNumber}`)); }

  // The places first: a total's formula names lines above and below it.
  let at = 5;
  const laid: { statement: Sheet; row: HistoryRow; at: number }[] = [], titles: [number, string][] = [];
  for (const [statement, title] of STATEMENTS) {
    titles.push([at++, title]);
    for (const row of got.statements[statement].rows) {
      laid.push({ statement, row, at });
      rows.set(`${statement}.${row.standardConcept}`, at);
      if (!rows.has(row.standardConcept)) rows.set(row.standardConcept, at);
      at++;
    }
    at++;
  }
  for (const [row, title] of titles) put(cells, `A${row}`, title, null, true);

  /** What a cell stands for: the figure of a later filing where one gives the year again, so the years are on one basis. */
  const value = (row: HistoryRow, key: string) => row.cells[key]?.restated?.value ?? row.values[key] ?? null;
  const byPlace = new Map(laid.map((l) => [l.at, l.row]));
  for (const { statement, row, at: place } of laid) {
    put(cells, `A${place}`, plainWords(row.label), null, row.subtotal);
    put(cells, `H${place}`, row.unit);
    const sum = got.sums.find((s) => s.statement === statement && s.total === row.standardConcept);
    const parts = sum?.parts.map((part) => ({ ...part, at: rows.get(`${statement}.${part.key}`) }));
    const format = row.unit.endsWith("per share") ? "#,##0.00" : MONEY;
    const notes: string[] = [...(row.care ? [row.care] : [])];
    for (const p of all) {
      const own = row.cells[p.key], year = p.kind === "annual" ? p.end.slice(0, 4) : "Last 12 months", here = value(row, p.key);
      if (here !== null) {
        // A total is a formula only where the lines do give the filed figure: nothing is bent to fit.
        const given = parts?.every((part) => part.at !== undefined) ? parts.reduce((total, part) => total + part.sign * (value(byPlace.get(part.at!)!, p.key) ?? 0), 0) : null;
        const fits = given !== null && Math.abs(given - here) <= 1;
        put(cells, `${p.c}${place}`, fits ? `=${parts!.map((part, i) => `${part.sign < 0 ? "-" : i ? "+" : ""}${p.c}${part.at}`).join("")}` : String(here), format);
        if (given !== null && !fits) notes.push(`${year}: the lines above give ${Math.round(given)}, the filing says ${here}`);
      } else {
        const why = own?.reason ?? row.reason;
        if (why) notes.push(`${year}: ${why}`);
      }
      const worked = own?.calculated ?? row.calculated;
      if (worked && here !== null) notes.push(`${year} worked out: ${worked}`);
      if (own?.care) notes.push(`${year}: ${own.care}`);
      if (own?.restated) notes.push(`${year}: first reported as ${row.values[p.key] ?? "nothing"}; taken from the filing of ${own.restated.filed}`);
    }
    // The same words for every year are said once.
    const said = new Map<string, string[]>();
    for (const note of notes) { const [, year, words] = /^([^:]*?)(?: worked out)?: (.*)$/s.exec(note) ?? [, "", note]; said.set(words!, [...(said.get(words!) ?? []), year!]); }
    if (notes.length) put(cells, `I${place}`, plainWords([...said].map(([words, years]) => `${years.filter(Boolean).join(", ")}${years.some(Boolean) ? ": " : ""}${words}`).join(" · ")));
  }

  put(cells, `A${at++}`, "Ratios", null, true);
  const ratio = (label: string, top: string, bottom: string, growth = false) => {
    const t = rowOf(top), b = rowOf(bottom);
    if (t === null || b === null) return;
    put(cells, `A${at}`, label);
    (growth ? columns : all).forEach(({ c }, i) => {
      if (growth && i === 0) return;
      const was = columns[i - 1]?.c;
      put(cells, `${c}${at}`, growth ? `=IF(OR(${c}${t}="",${was}${t}="",${was}${t}=0),"",${c}${t}/${was}${t}-1)` : `=IF(OR(${c}${t}="",${c}${b}="",${c}${b}=0),"",${c}${t}/${c}${b})`, PCT);
    });
    rows.set(label, at++);
  };
  ratio("Revenue growth", "Revenue", "Revenue", true);
  ratio("Operating margin", "OperatingIncomeLoss", "Revenue");
  ratio("Net margin", "NetIncomeLoss", "Revenue");
  ratio("Depreciation, share of revenue", "DepreciationAndAmortization", "Revenue");
  ratio("Capital expenditure, share of revenue", "CapitalExpenditure", "Revenue");

  // The parts of the business, as the report divides it; where it does not, the reason and no table.
  for (const [key, title] of [["revenueBySegment", "Revenue by segment"], ["profitBySegment", "Profit by segment"], ["revenueByRegion", "Revenue by region"]] as const) {
    const table = got.segments[key];
    at++;
    put(cells, `A${at}`, title, null, true);
    if (table.reason || table.care) put(cells, `I${at}`, plainWords([table.reason, table.care].filter(Boolean).join(" ")));
    at++;
    for (const part of [...(table.parts ?? []), ...(table.rest ? [table.rest] : [])]) {
      put(cells, `A${at}`, plainWords(part.name));
      for (const p of columns) { const n = part.values[p.key]; if (typeof n === "number") put(cells, `${p.c}${at}`, String(n), MONEY); }
      at++;
    }
  }
  if (got.gaps.length) {
    at++;
    put(cells, `A${at++}`, "Needed for a value and not filed under a standard name", null, true);
    for (const gap of got.gaps) { put(cells, `A${at}`, plainWords(gap.label)); put(cells, `I${at++}`, plainWords(`${gap.ends.map((end) => end.slice(0, 4)).join(", ")}: ${gap.reason}`)); }
  }
  return { tab: tab(at + 10), rowOf, years: annual.length, areas: (got.segments.revenueBySegment.parts ?? []).map((part) => part.name) };
}

/** The business areas on a tab of their own, each with its sales, their growth, and what it keeps of them where the report gives its profit under the
 *  same name. Formulas over the History tab only. Null where the report gives no division. */
export function areasSheet(history: ReturnType<typeof historySheet>): Tab | null {
  const from = history.tab.cells, columns = COLUMNS.slice(0, history.years), cells: Cells = {};
  /** The row of a part in one of History's tables: the first of that name under the table's title. */
  const rowUnder = (title: string, name: string): string | null => {
    const rows = Object.entries(from).filter(([ref]) => /^A\d+$/.test(ref)).map(([ref, cell]) => [Number(ref.slice(1)), cell.raw] as const).sort((a, b) => a[0] - b[0]);
    const head = rows.findIndex(([, raw]) => raw === title);
    if (head < 0) return null;
    for (const [row, raw] of rows.slice(head + 1)) {
      if (raw === plainWords(name)) return String(row);
      if (AREA_TABLES.includes(raw)) return null;
    }
    return null;
  };
  let at = 3;
  for (const name of history.areas) {
    const sold = rowUnder("Revenue by segment", name);
    if (sold === null) continue;
    const kept = rowUnder("Profit by segment", name);
    put(cells, `A${at++}`, plainWords(name), null, true);
    put(cells, `A${at}`, "Revenue");
    for (const c of columns) put(cells, `${c}${at}`, `=IF(History!${c}${sold}="","",History!${c}${sold})`, MONEY);
    const revenue = at++;
    put(cells, `A${at}`, "Growth");
    columns.slice(1).forEach((c, i) => { const was = columns[i]!; put(cells, `${c}${at}`, `=IF(OR(${c}${revenue}="",${was}${revenue}="",${was}${revenue}=0),"",${c}${revenue}/${was}${revenue}-1)`, PCT); });
    at++;
    if (kept !== null) {
      put(cells, `A${at}`, "Profit margin");
      for (const c of columns) put(cells, `${c}${at}`, `=IF(OR(History!${c}${kept}="",${c}${revenue}="",${c}${revenue}=0),"",History!${c}${kept}/${c}${revenue})`, PCT);
      at++;
    }
    at++;
  }
  if (at === 3) return null;
  put(cells, "A1", "Business areas, as the report divides the company (amounts in millions)", null, true);
  put(cells, "A2", "Year to", null, true);
  for (const c of columns) put(cells, `${c}2`, `=History!${c}2`, null, true);
  return { id: "lios-areas", name: "Business areas", cells, names: {}, rowCount: Math.max(100, at + 10), columnCount: 40, columnWidths: { A: 40, B: 16, C: 16, D: 16, E: 16, F: 16 }, frozen: { rows: 2, columns: 1 } };
}

/** One page for a person who will read no other: the value, what it rests on, and the business then and as forecast. Formulas only, so it follows
 *  every change in the other tabs. */
export function summarySheet(page: Page, history: ReturnType<typeof historySheet>): Tab {
  const cells: Cells = {}, currency = page.statements.income!.currency, columns = COLUMNS.slice(0, history.years);
  put(cells, "A1", plainWords(`${page.company.name}: what it may be worth`), null, true);
  const shown = (formula: string) => `=IF(DCF!B41<>"","",${formula})`;
  // Weak, middle and strong side by side at the top.
  put(cells, "A3", `Value of one share (${currency})`, null, true);
  put(cells, "B3", "Weak", null, true); put(cells, "C3", "Middle", null, true); put(cells, "D3", "Strong", null, true);
  put(cells, "A4", "If the business does worse, as expected, better");
  put(cells, "C4", `=IF(DCF!B41="",DCF!C83,"Not yet: see Still missing")`, "#,##0.00", true);
  put(cells, "B4", shown(`IF(DCF!B83="","Not filled yet",DCF!B83)`), "#,##0.00", true);
  put(cells, "D4", shown(`IF(DCF!D83="","Not filled yet",DCF!D83)`), "#,##0.00", true);
  put(cells, "A6", "Share price"); put(cells, "B6", `=IF(DCF!B4="","Type the price in DCF B4",DCF!B4)`, "#,##0.00");
  put(cells, "A7", "Middle value against price"); put(cells, "B7", shown(`IF(OR(DCF!B4="",DCF!B4=0),"",DCF!C83/DCF!B4-1)`), PCT);
  // The table in the DCF tab moves the two rates the value hangs on most.
  put(cells, "A8", "With slightly other rates: from"); put(cells, "B8", shown("MIN(DCF!B52:F56)"), "#,##0.00");
  put(cells, "A9", "… to"); put(cells, "B9", shown("MAX(DCF!B52:F56)"), "#,##0.00");
  put(cells, "A10", "What it rests on"); put(cells, "B10", "=DCF!C47");
  put(cells, "A11", "Still missing"); put(cells, "B11", `=IF(DCF!B41="","Nothing",DCF!B41)`);

  const bar = (row: number) => columns.forEach((c) => put(cells, `${c}${row + 1}`, `=IF(OR(${c}${row}="",MAX($B$${row}:$F$${row})<=0),"",REPT("■",ROUND(MAX(0,${c}${row})/MAX($B$${row}:$F$${row})*10,0)))`));
  put(cells, "A13", "The last years", null, true);
  const revenue = history.rowOf("Revenue"), margin = history.rowOf("Operating margin");
  put(cells, "A14", `Revenue (million ${currency})`); put(cells, "A16", "Operating margin");
  columns.forEach((c) => {
    put(cells, `${c}13`, `=VALUE(LEFT(History!${c}2,4))`, "0", true);
    if (revenue !== null) put(cells, `${c}14`, `=IF(History!${c}${revenue}="","",History!${c}${revenue})`, MONEY);
    if (margin !== null) put(cells, `${c}16`, `=History!${c}${margin}`, PCT);
  });
  if (revenue !== null) bar(14);
  if (!history.years) put(cells, "B13", plainWords(page.historyMissing ?? RENEW));

  put(cells, "A18", "The forecast (middle case)", null, true);
  put(cells, "A19", `Revenue (million ${currency})`); put(cells, "A21", "Cash left for owners and lenders");
  // Years 1, 3, 5, 7 and 10 of the DCF tab. Before there is a value, growth has nowhere to fade to: a forecast then would be a wild one.
  (["D", "F", "H", "J", "M"] as const).forEach((from, i) => {
    const c = COLUMNS[i]!;
    put(cells, `${c}18`, `="Year "&DCF!${from}22`, null, true);
    put(cells, `${c}19`, shown(`DCF!${from}78`), MONEY);
    put(cells, `${c}21`, shown(`DCF!${from}79`), MONEY);
    put(cells, `${c}20`, `=IF(OR(${c}19="",MAX($B$19:$F$19)<=0),"",REPT("■",ROUND(MAX(0,${c}19)/MAX($B$19:$F$19)*10,0)))`);
  });
  put(cells, "A23", "Behind this page: the calculation, the filed history, and where each filled number comes from (the other tabs).");
  return { id: "lios-summary", name: "Summary", cells, names: {}, rowCount: 40, columnCount: 6, columnWidths: { A: 38, B: 18, C: 18, D: 18, E: 18, F: 18 } };
}

/** One company picked to stand beside this one: its filed history, or why there is none. */
export interface Peer { ticker: string; history?: FiledHistory; missing?: string }
export const MOST_PEERS = 5;

/** The company beside those the person named, each by its newest filed year in its own currency (ratios only are compared). Filed figures and formulas. */
export function similarSheet(page: Page, peers: Peer[]): Tab {
  const cells: Cells = {};
  put(cells, "A1", "Similar companies, each by its newest filed year", null, true);
  // The ratios, which compare, stand first; the filed figures they come from after them.
  const head = ["Company", "Revenue growth", "Operating margin", "Depreciation share", "Capital expenditure share", "Year ends", "Currency", "Revenue (millions)", "Revenue year before (millions)", "Operating income (millions)", "Depreciation (millions)", "Capital expenditure (millions)"];
  head.forEach((words, i) => put(cells, `${"ABCDEFGHIJKL"[i]}2`, words, null, true));
  const lay = (row: number, name: string, history: FiledHistory | undefined, missing: string | undefined) => {
    put(cells, `A${row}`, plainWords(name));
    const annual = history?.periods.filter((p) => p.kind === "annual") ?? [], last = annual.at(-1), before = annual.at(-2);
    if (!history || !last) { put(cells, `B${row}`, plainWords(missing ?? "No filed year was found.")); return; }
    put(cells, `F${row}`, last.end); put(cells, `G${row}`, history.currency);
    const filed = (column: string, statement: Sheet, concept: string, key: string | undefined) => {
      const line = history.statements[statement].rows.find((r) => r.standardConcept === concept);
      const value = line && key ? line.cells[key]?.restated?.value ?? line.values[key] ?? null : null;
      if (value !== null) put(cells, `${column}${row}`, String(value), MONEY);
    };
    filed("H", "income", "Revenue", last.key); filed("I", "income", "Revenue", before?.key); filed("J", "income", "OperatingIncomeLoss", last.key);
    filed("K", "cashflow", "DepreciationAndAmortization", last.key); filed("L", "cashflow", "CapitalExpenditure", last.key);
    const share = (column: string, top: string) => put(cells, `${column}${row}`, `=IF(OR(${top}${row}="",H${row}="",H${row}=0),"",${top}${row}/H${row})`, PCT);
    put(cells, `B${row}`, `=IF(OR(H${row}="",I${row}="",I${row}=0),"",H${row}/I${row}-1)`, PCT);
    share("C", "J"); share("D", "K"); share("E", "L");
  };
  lay(3, page.company.name, page.history, page.historyMissing);
  peers.forEach((peer, i) => lay(4 + i, peer.history ? `${peer.history.company?.name ?? peer.ticker} (${peer.ticker})` : peer.ticker, peer.history, peer.missing));
  const median = 4 + peers.length + 1;
  put(cells, `A${median}`, "Middle of the similar ones (median)", null, true);
  for (const column of "BCDE") put(cells, `${column}${median}`, `=IF(COUNT(${column}4:${column}${3 + peers.length})=0,"",MEDIAN(${column}4:${column}${3 + peers.length}))`, PCT, true);
  const currencies = [...new Set([page.history, ...peers.map((peer) => peer.history)].flatMap((history) => (history ? [history.currency] : [])))];
  put(cells, `A${median + 3}`, currencies.length > 1 ? plainWords(`The amounts are in different currencies (${currencies.join(", ")}): compare the shares and the growth, not the amounts.`) : plainWords(`Amounts are in millions of ${currencies[0] ?? "the report's currency"}.`), null, true);
  put(cells, `A${median + 2}`, "Picked by the person or the AI, not by a rule: read what each does before leaning on the middle. No share prices, so no price multiples.");
  return { id: "lios-similar", name: "Similar companies", cells, names: {}, rowCount: 100, columnCount: 40, columnWidths: { A: 46, B: 21, C: 22, D: 24, E: 31, F: 14, G: 11, H: 24, I: 35, J: 33, K: 27, L: 36 }, frozen: { rows: 2, columns: 1 } };
}

/** The DCF with the two tabs around it: Summary first and open. */
export function withHistory(content: SpreadsheetContent, page: Page): SpreadsheetContent {
  const history = historySheet(page), [dcf, ...rest] = content.sheets;
  if (dcf?.id !== DCF_SHEET_ID) throw new Error("The valuation sheet starts with its DCF tab.");
  const summary = summarySheet(page, history);
  const similar = page.similar?.length ? [similarSheet(page, page.similar)] : [];
  const areas = areasSheet(history);
  return { ...content, sheets: [summary, dcf, history.tab, ...(areas ? [areas] : []), ...similar, ...rest], activeSheetId: summary.id };
}
