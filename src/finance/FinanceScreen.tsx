// Finance, first page: one company from its filings at the SEC, and its DCF put into a sheet. Opened like an Office screen
// (Office.tsx), so the chat stands beside it the same way.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { quiet, tell, tellPlainly } from "../failed";
import { openLink } from "../ipc";
import { Bar, Button, Field, Fold, Notice, State } from "../kit/parts";
import { coversPage } from "../kit/Sheet";
import { useAsks } from "../office/asks";
import { chatBeside } from "../office/beside";
import { keepDraft, newDraftName } from "../office/drafts";
import type { OfficeScreen } from "../office/Office";
import { openOffice } from "../office/open";
import { mayOpen, showScreen } from "../screens/contract";
import { finance } from "./contract";
import { dcfSheet, line, harmless, loadCompany, loadHistory, loadPeers, valuable, type Financials, type Page } from "./company";
import { MOST_PEERS } from "./history";
import { dcfCells } from "./valuationSheet";
import { standingSheets, startValuation } from "./value";
import { VALUATION_COST } from "../office/valuation";
import { PriceLine } from "./PriceLine";
import { inWords, type Day } from "./prices";
import "../office/office.css";
import "./finance.css";

const SHOWN: [keyof Page["statements"], string][] = [["income", "Revenue"], ["income", "OperatingIncomeLoss"], ["income", "NetIncomeLoss"], ["cashflow", "NetCashFromOperatingActivities"], ["cashflow", "CapitalExpenditure"], ["balance", "Cash"], ["balance", "LongTermDebtNoncurrent"]];
const millions = (currency: string, value: number) => `${currency} ${(value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })} m`;

/** The calculator's first answer after a start takes long (measured 25 s): one tiny sum is asked when the page first opens, so that the person's own does not wait.
 *  Without the add-on this says nothing; the search says what is wrong. */
let warmed = false;
function warmUp(): void {
  if (warmed) return;
  warmed = true;
  void finance("bond_price", { faceValue: 100, couponRatePct: 5, yearsToMaturity: 1, marketYieldPct: 5, frequency: 2 });
}

/** The DCF becomes an unsaved sheet of its own, with formulas: what is typed over there is worked out there. */
async function intoSheet(page: Page, similar: string): Promise<string> {
  const own = page.company.tickers[0] ?? page.company.name;
  const history = await loadHistory(own), content = dcfSheet({ ...page, ...history, similar: await loadPeers(similar, own) }), title = `${page.company.name} DCF`, name = newDraftName();
  await keepDraft({ name, kind: "sheet", title, data: { content, base: null, original: null, notKept: false } });
  openOffice({ kind: "sheet", from: "new", draft: name });
  return `Opened “${title}” as a new sheet. The share price is left for you to type.`;
}

/** The filed sheet at once, then the AI beside it. A reason it could not start is said; the sheet stays. */
async function valueIt(page: Page, similar: string): Promise<void> {
  const before = standingSheets();
  await intoSheet(page, similar);
  const why = await startValuation(page.company.name, page.company.tickers[0] ?? page.company.name, `${page.company.name} DCF`, before);
  if (why) tellPlainly(`The filed figures are in the sheet; the AI did not start. ${why}`)();
}

/** What the AI reads: the same numbers, each statement under its own name. */
function words(page: Page | null): string {
  if (!page) return "No company is shown yet.";
  const lines = [`${page.company.name} (${page.company.tickers.join(", ")})`];
  for (const got of Object.values(page.statements)) {
    lines.push(got!.title);
    for (const row of got!.rows) lines.push(`${row.label}: ${got!.periods.map((p) => `${p.end.slice(0, 4)} ${row.values[p.key] ?? row.emptyReasons?.[p.key] ?? "not filed"}${row.calculated?.[p.key] ? ` (calculated: ${row.calculated[p.key]})` : ""}`).join(", ")}`);
  }
  lines.push(...page.missing.map((m) => `Not available. ${m}`), ...page.notes.map((n) => `Note: ${n}`));
  return lines.join("\n");
}

/** What the value still needs, and where the figures come from: never a bare number. */
function Assumptions({ page }: { page: Page }) {
  const cells = dcfCells(dcfSheet(page)), percent = (ref: string) => `${(Number(cells[ref]!.raw) * 100).toFixed(1)} %`;
  const needed = ([["B5", "shares"], ["B6", "revenue"], ["B8", "preferred shares"], ["B9", "minority interest"], ["B63", "short-term investments"], ["B60", "debt"], ["B61", "lease liabilities"], ["B62", "cash"], ["D24", "EBITDA margin"], ["D25", "depreciation"], ["D26", "tax rate"], ["D27", "capital expenditure"], ["D29", "lease payments"]] as const).filter(([ref]) => !cells[ref] && (ref !== "D29" || cells.A29)).map(([, what]) => what);
  const annual = page.filings.find((filing) => /^(10-K|20-F|40-F)$/.test(filing.form));
  return <ul className="finance-assumed">
    {needed.length > 0 && <li>No value until the AI finds or you type {needed.join(", ")} in the sheet: the data does not have {needed.length > 1 ? "them" : "it"}, and LiOS does not put 0.
      {annual && <Button quiet dense onClick={() => void openLink(annual.filingUrl).catch(tell("The filing could not be opened."))}>Look in the {annual.form}</Button>}</li>}
    <li>Revenue growth {cells.D23 ? `${percent("D23")}: from the filings (latest year against the one before); LiOS assumes it fades to terminal growth` : "is needed: the filings do not give it"}.</li>
    <li>WACC, terminal growth and working capital are choices no filing gives: the sheet asks for them, and shows the value once they are there.</li>
    <li>Share price: type today's price in the sheet to see it beside the value.</li>
    <li>Ask the AI for more, such as what growth a share price assumes (a reverse DCF). With the sheet open it can write the answer into it.</li>
    <li>The value moves a lot with these. Change them in the sheet; it has a table of other values.</li>
  </ul>;
}

/** Only sentences known to be harmless are folded away, so the figures come soon; every other one stays in sight. */
function Notes({ notes }: { notes: string[] }) {
  const stands = notes.filter((note) => !harmless(note)), folded = notes.filter(harmless);
  return <>
    {stands.length > 0 && <Notice>{stands.join(" ")}</Notice>}
    {folded.length > 0 && <Fold title="More about these figures"><p>{folded.join(" ")}</p></Fold>}
  </>;
}

function Numbers({ got, concept }: { got: Financials; concept: string }) {
  const row = got.rows.find((r) => r.standardConcept === concept);
  if (!row) return null;
  const most = Math.max(...got.periods.map((p) => Math.abs(row.values[p.key] ?? 0)));
  return <section className="finance-line"><h4>{row.label}</h4>
    {got.periods.map((p, back) => { const value = line(got, concept, back); return <Bar key={p.key} compact label={`FY ${p.end.slice(0, 4)}`} left={value === null || !most ? null : Math.abs(value) / most * 100} says={value === null ? row.emptyReasons?.[p.key] ?? "not filed" : `${millions(got.currency, value)}${row.calculated?.[p.key] ? " · calculated" : ""}`} />; })}
    {got.periods.map((p) => row.calculated?.[p.key] && <p key={p.key} className="finance-source">FY {p.end.slice(0, 4)}: calculated, {row.calculated[p.key]}</p>)}
  </section>;
}

export default function FinanceScreen({ asked, onClose }: OfficeScreen) {
  const box = useRef<HTMLDivElement>(null);
  const [ticker, setTicker] = useState("");
  const [similar, setSimilar] = useState("");
  const typed = useRef("");
  typed.current = similar;
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [chat, setChat] = useState(false);
  const asks = useAsks();
  useEffect(warmUp, []);
  /** From the person's own file; gone with the company. */
  const [days, setDays] = useState<Day[] | null>(null);
  const prices = useRef<Day[] | null>(null);
  prices.current = days;
  /** Only the newest question's answer is shown. */
  const asking = useRef(0);
  const shown = useRef<Page | null>(null);
  shown.current = page;

  const find = async (name: string): Promise<Page | null> => {
    const mine = ++asking.current;
    setBusy(true); setProblem(""); setPage(null); setDays(null);
    try {
      const got = await loadCompany(name);
      if (mine !== asking.current) return null;
      setPage(got);
      return got;
    } catch (cause) {
      if (mine === asking.current) setProblem(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    } finally { if (mine === asking.current) setBusy(false); }
  };

  useLayoutEffect(() => (chat ? chatBeside() : coversPage(box.current!)), [chat]);
  // Nothing here is unsaved: another screen may simply take its place.
  useEffect(() => { if (asked) onClose(); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each request
  useEffect(() => showScreen({
    id: "finance:company", title: "Finance",
    read: async () => (prices.current ? `${words(shown.current)}\n${inWords(prices.current)}` : words(shown.current)),
    actions: [
      { name: "show_company", label: "Show a company", description: "Shows a US company's statements and filings from the SEC, by ticker.", inputs: { ticker: { type: "string", description: "For example \"AAPL\"." } }, required: ["ticker"], changes: false, undo: false,
        run: async (input) => { setTicker(String(input.ticker ?? "")); const got = await find(String(input.ticker ?? "")); if (!got) throw new Error("Another company was asked for meanwhile."); return { said: words(got) }; } },
      { name: "into_sheet", label: "DCF into a sheet", description: "Opens the shown company's discounted cash flow as a new sheet with formulas; change its cells to see the value follow.", inputs: { similar: { type: "string", description: `Optional: up to ${MOST_PEERS} tickers of similar companies for their own tab, for example \"MSFT, GOOG\".` } }, required: [], changes: false, undo: false,
        run: async (input, by, from) => { if (by === "ai") mayOpen(from); if (!shown.current) throw new Error("Show a company first."); return { said: await intoSheet(shown.current, String(input.similar ?? typed.current)) }; } },
    ],
  }), []); // eslint-disable-line react-hooks/exhaustive-deps -- reads what is shown through `shown`

  return createPortal(
    <div ref={box} className={chat ? "office beside" : "office"} role="dialog" aria-modal={!chat} aria-label="Finance" tabIndex={-1} data-testid="finance">
      <header className="office-head">
        <h2 className="ellipsis">Finance</h2>
        <span className="office-state" />
        <Button quiet={chat || !asks} ink={!chat && asks} aria-pressed={chat} onClick={() => setChat(!chat)}>{chat ? "Hide chat" : asks ? "The AI asks you something" : "Ask the AI"}</Button>
        <Button quiet onClick={onClose}>Close</Button>
      </header>
      <div className="office-body finance">
        <form className="finance-find" onSubmit={(e) => { e.preventDefault(); void find(ticker).catch(quiet("said under the box")); }}>
          <Field label="Company that files with the SEC, by its ticker" value={ticker} onChange={setTicker} placeholder="AAPL" autoFocus />
          <Button main type="submit" busy={busy} disabled={!ticker.trim()}>Find</Button>
        </form>
        {busy && <State kind="loading" title="Reading the filings at the SEC…" />}
        {problem && <Notice kind="error">{problem}</Notice>}
        {page && <>
          <h3>{page.company.name} ({page.company.tickers.join(", ")})</h3>
          {page.company.sicDescription && <p>{page.company.sicDescription}</p>}
          {page.missing.map((m) => <Notice key={m} kind="warning">Not available. {m}</Notice>)}
          <Fold title="Source" note="SEC EDGAR, as filed">{Object.values(page.statements).map((got) => <p key={got!.statement} className="finance-source">{got!.title}. Source: SEC EDGAR, filing {got!.periods[0]!.accessionNumber}.</p>)}</Fold>
          <Notes notes={page.notes} />
          {!valuable(page.company) ? <p>A cash-flow valuation does not fit a bank or an insurer, so there is no sheet.</p>
            : page.statements.income && <><Assumptions page={page} /><Field label={`Similar companies, up to ${MOST_PEERS} tickers (you can leave it empty)`} value={similar} onChange={setSimilar} placeholder="MSFT, GOOG" /><p className="finance-source">{VALUATION_COST}</p><Button main onClick={() => void valueIt(page, similar).catch(tell("The sheet could not be made."))}>Value it with the AI</Button> <Button quiet onClick={() => void intoSheet(page, similar).catch(tell("The sheet could not be made."))}>Only the filed numbers</Button></>}
          <PriceLine days={days} onDays={setDays} />
          <div className="finance-lines">{SHOWN.map(([from, concept]) => page.statements[from] && <Numbers key={from + concept} got={page.statements[from]!} concept={concept} />)}</div>
          <h3>Newest filings</h3>
          <ul className="finance-filings">{page.filings.map((f) => <li key={f.accessionNumber}><Button quiet dense onClick={() => void openLink(f.filingUrl).catch(tell("The filing could not be opened."))}>{f.form}, filed {f.filingDate}</Button></li>)}</ul>
        </>}
      </div>
    </div>, document.body);
}
