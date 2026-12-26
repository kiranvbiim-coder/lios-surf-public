// Company watch, a test version: closing prices and headlines from Massive with the person's own key. No example numbers, nothing "live", nothing to the AI.
import { useEffect, useRef, useState } from "react";
import { humanErrorOr } from "../humanError";
import { openLink } from "../ipc";
import { AskFirst } from "../kit/AskFirst";
import { Button, Notice, State } from "../kit/parts";
import { openOffice } from "../office/open";
import { age } from "./compute";
import { closeBoards } from "./view";
import { due, watchAdd, watchKey, watchRefresh, watchRemove, watchState, type Watch, type Watched } from "./watch";

const TERMS = "https://massive.com/legal/individuals-terms-of-service";
const plain = (error: unknown): string => humanErrorOr(String(error instanceof Error ? error.message : error).replace(/^Error: /, ""), "do that with Company watch");
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const price = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CompanyWatch() {
  const [watch, setWatch] = useState<Watch | null>(null), [wrong, setWrong] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null);
  const [key, setKey] = useState(""), [name, setName] = useState(""), gone = useRef(false);
  const act = async (what: string, work: () => Promise<Watch>): Promise<boolean> => {
    setBusy(what); setWrong(null);
    try { const next = await work(); if (!gone.current) setWatch(next); return true; }
    catch (e) { if (!gone.current) setWrong(plain(e)); return false; }
    finally { if (!gone.current) setBusy(null); }
  };
  // Once a day after the close, when the page is open: what was read before and is older than that close.
  useEffect(() => {
    gone.current = false;
    void (async () => {
      let now: Watch;
      try { now = await watchState(); } catch (e) { setWrong(plain(e)); return; }
      if (gone.current) return;
      setWatch(now);
      if (!now.hasKey) return;
      for (const company of now.companies) if (due(company, Date.now()) && (gone.current || !(await act(company.ticker, () => watchRefresh(company.ticker))))) break;
    })();
    return () => { gone.current = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!watch) return wrong ? <Notice kind="error">{wrong}</Notice> : <State kind="loading" title="Opening Company watch" />;
  return (
    <div className="watch">
      <p className="k-says"><span className="board-tag">TEST VERSION</span> Daily closing prices and news headlines of US companies. Not live.</p>
      <p className="k-says">For your private use only (Massive's terms): this source is not for work or a business. <Button quiet dense onClick={() => void openLink(TERMS)}>Read the terms</Button></p>
      {wrong && <Notice kind="error">{wrong}</Notice>}
      {!watch.hasKey ? <>
        <ol className="watch-steps">
          <li>Make a free account at massive.com. <Button quiet dense onClick={() => void openLink("https://massive.com")}>Open massive.com</Button></li>
          <li>There, open your dashboard and copy your API key.</li>
          <li>Paste it here and press Save. It is kept in this computer's password store and sent only to api.massive.com.</li>
        </ol>
        <form className="board-web" onSubmit={(e) => { e.preventDefault(); void act("key", () => watchKey(key)).then((ok) => { if (ok) setKey(""); }); }}>
          <input type="password" aria-label="Massive key" autoComplete="off" value={key} maxLength={80} onChange={(e) => setKey(e.target.value)} />
          <Button type="submit" main busy={busy === "key"} disabled={!key.trim()}>Save</Button>
        </form>
      </> : <>
        <form className="board-web" onSubmit={(e) => { e.preventDefault(); const wanted = name.trim().toUpperCase(); void act(wanted, () => watchAdd(wanted)).then((ok) => { if (ok) { setName(""); void act(wanted, () => watchRefresh(wanted)); } }); }}>
          <input type="text" aria-label="Ticker of a company" placeholder="Ticker, like AAPL" value={name} maxLength={12} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim() || busy !== null}>Watch it</Button>
        </form>
        {watch.companies.length === 0 && <p className="k-says">No company yet. Type a ticker above; the free key allows about two companies a minute.</p>}
        <div className="watch-list">{watch.companies.map((c) => <Card key={c.ticker} company={c} busy={busy === c.ticker} off={busy !== null}
          refresh={() => void act(c.ticker, () => watchRefresh(c.ticker))} remove={() => void act(c.ticker, () => watchRemove(c.ticker))} />)}</div>
        <div className="k-actions">
          <AskFirst label="Remove the key" question="Remove your Massive key, and the prices and headlines read with it? The list of companies stays." yes="Yes, remove" no="Keep it" onYes={() => void act("key", () => watchKey(null))} />
        </div>
      </>}
      <div className="k-actions"><Button quiet onClick={() => { closeBoards(); openOffice({ kind: "finance", from: "new" }); }}>A company's filed figures</Button></div>
    </div>
  );
}

function Card({ company, busy, off, refresh, remove }: { company: Watched; busy: boolean; off: boolean; refresh: () => void; remove: () => void }) {
  const bars = company.bars, last = bars.at(-1), before = bars.at(-2);
  const change = last && before ? (last[1] / before[1] - 1) * 100 : null;
  const low = Math.min(...bars.map((b) => b[1])), tall = Math.max(...bars.map((b) => b[1])) - low;
  const span = bars.length > 1 ? last![0] - bars[0]![0] : 0;
  return (
    <section className="board-part" aria-label={company.ticker}>
      <header><h3>{company.ticker}</h3>
        <span className="k-actions"><Button quiet dense busy={busy} disabled={off && !busy} onClick={refresh}>Refresh</Button><Button quiet dense disabled={off} aria-label={`Stop watching ${company.ticker}`} onClick={remove}>Remove</Button></span>
      </header>
      {company.problem && <p className="board-warn" role="alert">{company.problem}{last ? " What is shown was read before." : ""}</p>}
      {last ? <>
        <p className="board-big">{price(last[1])}</p>
        <p className="fine">Close of {day.format(last[0])}{change === null ? "" : `, ${change >= 0 ? "+" : "−"}${Math.abs(change).toFixed(2)}% on the day before`}{company.readAt ? ` · read ${age(company.readAt, Date.now())}` : ""}</p>
        {span > 0 && <figure className="board-line">
          <svg viewBox="0 0 600 150" role="img" aria-label={`Closing prices since ${day.format(bars[0]![0])}, lowest ${price(low)}, highest ${price(low + tall)}`}>
            <polyline points={bars.map(([at, close]) => `${((at - bars[0]![0]) / span) * 580 + 10},${tall ? 130 - ((close - low) / tall) * 110 : 75}`).join(" ")} />
          </svg>
          <figcaption><span>{day.format(bars[0]![0])}</span><span>{day.format(last[0])}</span></figcaption>
        </figure>}
      </> : !company.problem && <p className="fine">Not read yet: press Refresh.</p>}
      {company.news.length > 0 && <ul className="watch-news">{company.news.map((n) => <li key={n.url}>
        <button type="button" className="link" title={n.url} onClick={() => void openLink(n.url)}>{n.title}</button>
        <small>{[n.source, Number.isNaN(Date.parse(n.at)) ? "" : day.format(Date.parse(n.at))].filter(Boolean).join(" · ")}</small>
      </li>)}</ul>}
    </section>
  );
}
