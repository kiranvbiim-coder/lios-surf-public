// One company from its own filings at the SEC (US ones, and those abroad that file 20-F or 40-F). Nothing that decides which number is shown is left unsaid (docs/FINANCE.md J-9):
// company, statement, period are asked for by name, and an answer that does not name the same is refused (J-10).
import { finance } from "./contract";
import { MOST_PEERS, RENEW, withHistory, type FiledHistory, type Peer } from "./history";
import { buildDcfSheet, type DcfSheetInput, type DcfSheetInputs, type InputOrigin } from "./valuationSheet";

export const YEARS = 5;
type Statement = "income" | "balance" | "cashflow";
const STATEMENT_NAMES: Record<Statement, string> = { income: "Income statement", balance: "Balance sheet", cashflow: "Cash flow statement" };

export interface Company { cik: number; name: string; tickers: string[]; sic: string | null; sicDescription: string | null }
export interface Period { key: string; end: string; accessionNumber: string; form?: string | null }
export interface Financials {
  /** What the answer calls itself; the screen shows this, never the words of the button (J-10). */
  title: string; company: Company;
  accounting?: string; note?: string; statement: Statement; periodicity: "annual"; currency: string; scale: "units";
  /** Newest first. */
  periods: Period[];
  /** By period: how a value that was not filed was worked out, and why one is empty. */
  rows: { standardConcept: string; label: string; values: Record<string, number | null>; calculated?: Record<string, string>; emptyReasons?: Record<string, string>; unit?: string; /** A later filing's other value, by period. */ restated?: Record<string, string> }[];
  /** Lines no filing has a figure for. */
  notReported?: string[];
}
export interface Filing { accessionNumber: string; form: string; filingDate: string; filingUrl: string }
/** One input of the add-on's `valuation_inputs`, as far as the sheet uses it. */
export interface InputRow { key: string; kind: "filed" | "official" | "provider" | "worked_out" | "taken_as_zero" | "missing"; value: number | null; unit: string | null; name: string | null; as_of: string | null; reason: string | null; counts?: boolean | null }

export interface Page {
  /** From `valuation_inputs`; absent with an add-on that does not have it. */ inputs?: InputRow[];
  company: Company;
  /** Fetched when a valuation sheet is opened; `historyMissing` says why there is none. */
  history?: FiledHistory;
  historyMissing?: string;
  /** Companies the person named to stand beside this one. */
  similar?: Peer[];
  /** A statement that could not be had is absent; `missing` says why. */
  statements: Partial<Record<Statement, Financials>>;
  filings: Filing[];
  missing: string[];
  /** What the answers asked to be read beside their numbers, each once. */
  notes: string[];
}

/** A cash-flow valuation does not fit a bank or an insurer (SIC 60xx to 64xx). */
export const valuable = (company: Company): boolean => !/^6[0-4]\d\d$/.test(company.sic ?? "");

/** The add-on's tools answer `{ result }`, as data or as text. */
function payload(data: unknown): Record<string, unknown> {
  let value = data;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { /* the sentence of a tool that answered in words, refused below */ } }
  const inner = (value as { result?: unknown } | null)?.result ?? value;
  if (!inner || typeof inner !== "object") throw new Error(typeof inner === "string" && inner ? inner.slice(0, 300) : "The finance add-on sent an answer LiOS cannot read.");
  return inner as Record<string, unknown>;
}

async function ask(tool: string, inputs: Record<string, unknown>): Promise<Record<string, unknown> & { note?: string }> {
  const answer = await finance(tool, inputs);
  if (!answer.ok) throw new Error(`${answer.reason} ${answer.whatToDo}`.trim());
  return { ...payload(answer.data), ...(answer.note ? { note: answer.note } : {}) };
}

const sameCompany = (company: Company | undefined, ticker: string) => !!company?.tickers.some((t) => t.toUpperCase() === ticker);

export async function statement(ticker: string, name: Statement): Promise<Financials> {
  const got = (await ask("sec_financials", { ticker, statement: name, periodicity: "annual", periods: YEARS })) as unknown as Financials;
  if (got.statement !== name || got.periodicity !== "annual" || got.scale !== "units" || !got.currency || !got.title || !sameCompany(got.company, ticker) || !got.periods?.length || !Array.isArray(got.rows))
    throw new Error(`Asked for the ${STATEMENT_NAMES[name].toLowerCase()} of ${ticker} and got something else, so it is not shown.`);
  return got;
}

export async function loadCompany(input: string): Promise<Page> {
  const ticker = input.trim().toUpperCase().replace(".", "-");
  if (!/^[A-Z][A-Z0-9-]{0,9}$/.test(ticker)) throw new Error("Type the company's ticker, for example AAPL or INFY.");
  const listed = await ask("sec_filings", { ticker, forms: ["10-K", "10-Q", "8-K", "20-F", "40-F", "6-K"], limit: 12 });
  const company = listed.company as Company | undefined;
  if (!sameCompany(company, ticker)) throw new Error(`No company with the ticker ${ticker} files with the SEC.`);
  const page: Page = { company: company!, statements: {}, filings: (listed.filings as Filing[] | undefined) ?? [], missing: [], notes: listed.note ? [listed.note] : [] };
  // One after the other: the SEC limits how often it may be asked.
  for (const name of ["income", "balance", "cashflow"] as const) {
    try {
      const got = await statement(ticker, name);
      page.statements[name] = got;
      if (got.note && !page.notes.includes(got.note)) page.notes.push(got.note);
    }
    catch (cause) { page.missing.push(`${STATEMENT_NAMES[name]}: ${cause instanceof Error ? cause.message : String(cause)}`); }
  }
  page.notes = once(page.notes);
  if (valuable(page.company)) {
    // An add-on from before this tool answers with a refusal: the sheet is then built from the statements alone, and what they lack stays needed.
    const got = await finance<{ rows?: InputRow[] }>("valuation_inputs", { ticker });
    const rows = got.ok ? (payload(got.data) as { rows?: InputRow[] }).rows : undefined;
    if (rows) page.inputs = rows;
  }
  return page;
}

/** The filed history for the workbook's History tab. Never refuses: without it the tab says why, and no half table is filled. */
export async function loadHistory(ticker: string): Promise<Pick<Page, "history" | "historyMissing">> {
  const answer = await finance<unknown>("sec_financials", { ticker, statement: "all" });
  // An add-on from before this answer refuses the word "all".
  if (!answer.ok) return { historyMissing: /statement|invalid|enum/i.test(answer.reason) ? RENEW : `The filed history could not be read: ${`${answer.reason} ${answer.whatToDo}`.trim()}` };
  const got = payload(answer.data) as { data?: unknown; periods?: unknown; statements?: unknown };
  const data = (got.data ?? got) as Partial<FiledHistory>;
  return data.periods && data.statements && data.sums && data.segments && data.gaps && data.currency ? { history: data as FiledHistory } : { historyMissing: RENEW };
}

/** The similar companies the person named ("MSFT, GOOG"), each with its filed history or why there is none. One after the other: the SEC limits how often
 *  it may be asked. */
export async function loadPeers(typed: string, own: string): Promise<Peer[]> {
  const tickers = [...new Set(typed.split(/[\s,;]+/).map((t) => t.trim().toUpperCase().replace(".", "-")).filter((t) => t !== "" && t !== own.toUpperCase()))];
  if (tickers.length > MOST_PEERS) throw new Error(`Name at most ${MOST_PEERS} similar companies.`);
  const bad = tickers.find((t) => !/^[A-Z][A-Z0-9-]{0,9}$/.test(t));
  if (bad) throw new Error(`“${bad}” is not a ticker. Type them with commas, for example MSFT, GOOG.`);
  const peers: Peer[] = [];
  for (const ticker of tickers) {
    const got = await loadHistory(ticker);
    peers.push({ ticker, ...(got.history ? { history: got.history } : { missing: got.historyMissing }) });
  }
  return peers;
}

const NOT_FOUND = "Not found in these filings:";

/** "Treasury stock: FY 2025 TreasuryStockCommonValue, FY 2024 …" names the filing's own tags: a person needs only which line it is.
 *  What the sentence says before the list ("… may not be comparable") stays. */
function plain(sentence: string): string {
  const at = sentence.search(/[^:;.]+: FY \d{4} [A-Z][a-z0-9]+[A-Z]/);
  if (at < 0) return sentence;
  const names = [...sentence.slice(at).matchAll(/([^:;.]+): FY/g)].map((found) => found[1]!.trim()).join(", ");
  const said = sentence.slice(0, at).replace(/:\s*$/, "");
  return said ? `${said} (${names}).` : `The lines this concerns: ${names}.`;
}

/** Only the kinds of sentence known to change nothing about a figure shown may be folded away. One nobody here has seen yet stays in sight. */
export const harmless = (sentence: string) => /^(Not found in these filings:|A later filing gives another value for an older period|The later value stands beside it|Where a value is empty, the reason stands beside it|The lines this concerns:)/.test(sentence);


/** Each sentence of the answers' notes one time: the three statements repeat them. One that only names a field of the answer says nothing to a person,
 *  who sees the reason itself beside each empty figure. */
export function once(notes: string[]): string[] {
  const sentences = notes.flatMap((note) => note.split(/(?<=\.)\s+(?=[A-Z])/)).map(plain);
  const kept = [...new Set(sentences)].filter((sentence) => !sentence.includes("emptyReasons"));
  // One list of what was not found, not one for each statement.
  const lists = kept.filter((sentence) => sentence.startsWith(NOT_FOUND));
  if (lists.length < 2) return kept;
  const one = `${NOT_FOUND} ${[...new Set(lists.flatMap((list) => list.slice(NOT_FOUND.length).replace(/\.$/, "").split(",").map((item) => item.trim())))].join(", ")}.`;
  return kept.flatMap((sentence) => (sentence === lists[0] ? [one] : sentence.startsWith(NOT_FOUND) ? [] : [sentence]));
}

/** A line of the newest year, or of `back` years before it. null: the company did not file it. */
export function line(got: Financials | undefined, concept: string, back = 0): number | null {
  const period = got?.periods[back];
  return period ? got.rows.find((r) => r.standardConcept === concept)?.values[period.key] ?? null : null;
}

/** The answer has the line, empty: the add-on looked and the filing has none. A line it never looks for is not 0, it is unknown. */
const lookedFor = (got: Financials, concept: string) => got.rows.some((r) => r.standardConcept === concept);

/** The DCF's starting numbers, in millions. What is not filed stays empty and marked "Needed": never a guess. */
export function dcfSheet(page: Page) {
  const { income, balance, cashflow } = page.statements;
  if (!income) throw new Error("Without the income statement there is nothing to value.");
  if (!valuable(page.company)) throw new Error("A cash-flow valuation does not fit a bank or an insurer, so there is no sheet.");
  const year = income.periods[0]!.end;
  // Lines of another year are not mixed into this one.
  const same = (got: Financials | undefined) => (got?.periods[0]?.end === year && got.currency === income.currency ? got : undefined);
  const b = same(balance), c = same(cashflow);
  const filed = (from: Financials, value: number | null): DcfSheetInput<number> => ({
    value, origin: value === null ? { kind: "needed" } : { kind: "observed", provider: `SEC EDGAR ${from.periods[0]!.form ?? "filing"} ${from.periods[0]!.accessionNumber}`, asOf: from.periods[0]!.end },
  });
  const assumed = (value: number): DcfSheetInput<number> => ({ value, origin: { kind: "default" } satisfies InputOrigin });
  const ratio = (top: number | null, bottom: number | null) => (top === null || !bottom ? null : top / bottom);
  const millions = (value: number | null) => (value === null ? null : value / 1e6);

  const revenue = line(income, "Revenue"), before = line(income, "Revenue", 1), operating = line(income, "OperatingIncomeLoss");
  const da = line(c, "DepreciationAndAmortization"), capex = line(c, "CapitalExpenditure");
  const tax = ratio(line(income, "IncomeTaxExpenseBenefit"), line(income, "PretaxIncome"));
  const cash = line(b, "Cash"), longDebt = line(b, "LongTermDebtNoncurrent"), nowDebt = line(b, "DebtCurrent");
  // No debt line at all is not the same as no debt.
  const debt = longDebt === null && nowDebt === null ? null : (longDebt ?? 0) + (nowDebt ?? 0);
  const ifrs = income.accounting === "IFRS";
  // US: a finance lease is debt; an operating lease's rent is already in the operating cost. IFRS: no lease's payment is in the sheet's operating cash, so all count.
    /** A line a balance sheet that was read does not have is 0, and said to be; without a balance sheet it is needed. */
  const absent = (concept: string): DcfSheetInput<number> => (b && line(b, concept) !== null ? filed(b, millions(line(b, concept))) : b && lookedFor(b, concept) ? { value: 0, origin: { kind: "default" } } : { value: null, origin: { kind: "needed" } });
  const needed: DcfSheetInput<number> = { value: null, origin: { kind: "needed" } };
  const growth = ratio(revenue, before);
  const built: DcfSheetInputs = {
    symbol: page.company.tickers[0] ?? page.company.name, currency: income.currency, note: page.notes.join(" "),
    price: needed,
    shares: filed(income, millions(line(income, "WeightedAverageSharesDiluted"))),
    baseRevenue: filed(income, millions(revenue)),
    netDebt: needed,
    debtParts: {
      debt: filed(b ?? income, millions(debt)),
      // Under IFRS the payments come off the cash flow instead (row 29); only the add-on knows them, so without it both are the person's.
      leases: ifrs ? needed : absent("FinanceLeases"),
      leasesWhy: ifrs ? "Under IFRS the lease payments come off the cash flow (row 29) and this debt is not counted: type 0 here, and the payments' share of revenue in D29." : "Finance leases count; operating leases do not: their rent is already in the operating cost.",
      cash: filed(b ?? income, millions(cash)),
      shortTerm: absent("ShortTermInvestments"),
    },
    preferred: absent("PreferredStock"), minority: absent("MinorityInterest"), nonOperating: assumed(0),
    // Choices about this company: the person's, or the AI's with its reason. No number of LiOS's own.
    wacc: needed, terminalGrowth: needed,
    startGrowth: filed(income, growth === null ? null : growth - 1),
    ebitdaMargin: filed(c ?? income, ratio(operating === null || da === null ? null : operating + da, revenue)),
    daPercent: filed(c ?? income, ratio(da, revenue)),
    taxRate: filed(income, tax !== null && tax >= 0 && tax <= 0.5 ? tax : null),
    capexPercent: filed(c ?? income, ratio(capex, revenue)),
    nwcPercent: needed,
    ...(ifrs ? { leaseShare: needed } : {}),
  };
  return withHistory(buildDcfSheet(page.inputs ? withInputs(built, page.inputs, income.accounting === "IFRS", income.currency) : built), page);
}

/** What `valuation_inputs` knows goes over what the statements alone gave: debt with its short-term part, leases by the rule for the company's
 *  accounting, what is beside the business, and the parts of the discount rate an office publishes. A 0 only where the add-on says it looked. */
function withInputs(built: DcfSheetInputs, rows: InputRow[], ifrs: boolean, currency: string): DcfSheetInputs {
  const row = (key: string) => rows.find((r) => r.key === key);
  const needed: DcfSheetInput<number> = { value: null, origin: { kind: "needed" } };
  /** A row of the add-on as a cell: percentages as fractions; a unit that is not the cell's is not taken. */
  const cell = (key: string, unit: string): DcfSheetInput<number> | null => {
    const r = row(key);
    if (!r || r.kind === "missing" || r.value === null) return null;
    if (r.kind === "taken_as_zero") return { value: 0, origin: { kind: "default" } };
    const percent = unit === "%";
    if (r.unit !== unit && !(percent && r.unit === "ratio")) return null;
    return { value: percent && r.unit === "%" ? r.value / 100 : r.value, origin: { kind: "observed", provider: r.name ?? "the add-on", asOf: r.as_of ?? "" } };
  };
  const money = `million ${currency}`, amount = (key: string) => cell(key, money);
  const add = (a: DcfSheetInput<number> | null, b: DcfSheetInput<number> | null): DcfSheetInput<number> => (a?.value == null || b?.value == null ? needed : { value: a.value + b.value, origin: a.origin.kind === "observed" ? a.origin : b.origin });
  /** A line of the debt. One the add-on says is inside another already (`counts` false) is 0 here. */
  const counted = (key: string): DcfSheetInput<number> | null => (row(key)?.counts === false ? { value: 0, origin: { kind: "default" } } : amount(key));
  const leaseDebt = amount("lease_liabilities"), finance = row("finance_leases");
  const parts = built.debtParts!;
  const out: DcfSheetInputs = {
    ...built,
    shares: cell("shares", "million shares") ?? built.shares,
    baseRevenue: amount("revenue") ?? built.baseRevenue,
    startGrowth: cell("revenue_growth", "%") ?? built.startGrowth,
    ebitdaMargin: cell("ebitda_margin", "%") ?? built.ebitdaMargin,
    daPercent: cell("depreciation_share", "%") ?? built.daPercent,
    taxRate: cell("tax_rate", "%") ?? built.taxRate,
    capexPercent: cell("capital_expenditure_share", "%") ?? built.capexPercent,
    debtParts: {
      debt: add(counted("long_term_debt"), counted("short_term_debt")),
      leases: ifrs ? { value: 0, origin: { kind: "default" } } : counted("finance_leases") ?? needed,
      leasesWhy: ifrs ? `Not counted${leaseDebt?.value != null ? ` (${leaseDebt.value.toLocaleString("en-US")} million)` : ""}: the lease payments are taken off the cash flow (row 29).` : (finance?.counts === false ? finance.reason : null) ?? parts.leasesWhy,
      cash: amount("cash") ?? needed,
      shortTerm: amount("short_term_investments") ?? needed,
    },
    preferred: amount("preferred") ?? needed,
    minority: amount("minority_interest") ?? needed,
    waccParts: { B66: cell("riskless_rate", "%") ?? undefined, B67: cell("beta", "ratio") ?? undefined, B68: cell("market_premium", "%") ?? undefined, B69: cell("country_premium", "%") ?? undefined, B70: cell("cost_of_debt", "%") ?? undefined },
  };
  const beside = amount("non_operating");
  const other = row("non_operating"), why = other?.reason ? ` ${other.reason}` : "";
  // Found, looked for in vain, or not known: the cell says which (decision E).
  if (!beside) Object.assign(out, { nonOperating: needed, nonOperatingWhy: `Not known, so none are added; type a figure if there are some.${why}` });
  else if (other!.kind === "taken_as_zero") Object.assign(out, { nonOperating: beside, nonOperatingWhy: `Looked for in the filing, none found: 0.${why}` });
  else Object.assign(out, { nonOperating: beside, nonOperatingWhy: "Long-term securities the company could sell, added to the value beside the business; take them out if you do not agree." });
  if (ifrs) Object.assign(out, { leaseShare: cell("lease_payments_share", "%") ?? needed, leaseWhy: row("lease_payments_share")?.reason ?? undefined });
  const netDebt = amount("net_debt");
  if (netDebt?.value != null) out.netDebtSaid = netDebt.value;
  return out;
}
