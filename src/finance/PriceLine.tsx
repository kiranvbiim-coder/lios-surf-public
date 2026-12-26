import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { inWords, readPrices, runs, type Day } from "./prices";

const WIDE = 1000, HIGH = 220, MOST_BYTES = 2 * 1024 * 1024;

/** The chart's place: empty until the person gives a price file. One SVG line, no chart library. */
export function PriceLine({ days, onDays }: { days: Day[] | null; onDays: (days: Day[] | null) => void }) {
  const [problem, setProblem] = useState("");
  const [at, setAt] = useState<number | null>(null);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setProblem(""); setAt(null);
    try {
      if (file.size > MOST_BYTES) throw new Error("The file is larger than 2 MB.");
      onDays(readPrices(await file.text()));
    } catch (cause) { onDays(null); setProblem(cause instanceof Error ? cause.message : String(cause)); }
  };

  const priced = days?.filter((d): d is { date: string; close: number } => d.close !== null) ?? [];
  const from = priced.length ? Date.parse(priced[0]!.date) : 0, span = priced.length ? Date.parse(priced[priced.length - 1]!.date) - from : 0;
  const low = Math.min(...priced.map((d) => d.close)), tall = Math.max(...priced.map((d) => d.close)) - low;
  const x = (date: string) => (span ? (Date.parse(date) - from) / span * WIDE : WIDE / 2);
  const y = (close: number) => (tall ? HIGH - (close - low) / tall * HIGH : HIGH / 2);
  const shown = at === null ? null : priced[Math.min(at, priced.length - 1)] ?? null;
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), want = from + (e.clientX - box.left) / box.width * span;
    let best = 0;
    priced.forEach((d, i) => { if (Math.abs(Date.parse(d.date) - want) < Math.abs(Date.parse(priced[best]!.date) - want)) best = i; });
    setAt(best);
  };
  const key = (e: KeyboardEvent) => {
    const to = e.key === "ArrowLeft" ? (at ?? priced.length) - 1 : e.key === "ArrowRight" ? (at ?? -1) + 1 : e.key === "Home" ? 0 : e.key === "End" ? priced.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    setAt(Math.max(0, Math.min(priced.length - 1, to)));
  };

  return <section className="finance-price">
    <h4>Share price</h4>
    {!days && <p>No price chart yet. Choose your own file of dates and closing prices (CSV). It is drawn here and not kept.</p>}
    {problem && <p role="alert">{problem}</p>}
    <label className="finance-source">Price file (CSV) <input type="file" accept=".csv,text/csv" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
    {days && <>
      <p className="finance-source">{inWords(days)}</p>
      <p className="finance-source">Drawn as your file gives the closing prices: a share split shows as a drop unless they are adjusted.</p>
      <svg className="finance-price-line" viewBox={`-4 -4 ${WIDE + 8} ${HIGH + 8}`} preserveAspectRatio="none" role="img" tabIndex={0} aria-label={`${inWords(days)} Arrow keys read one day.`}
        onPointerMove={point} onPointerLeave={() => setAt(null)} onKeyDown={key}>
        {runs(days).map((run) => <polyline key={run[0]!.date} points={(run.length === 1 ? [run[0]!, run[0]!] : run).map((d) => `${x(d.date)},${y(d.close)}`).join(" ")} />)}
        {shown && <line x1={x(shown.date)} x2={x(shown.date)} y1={0} y2={HIGH} />}
      </svg>
      <p className="finance-source" aria-live="polite">{shown ? `${shown.date}: ${shown.close.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "Point at the line, or use the arrow keys, to read a day."}</p>
    </>}
  </section>;
}
