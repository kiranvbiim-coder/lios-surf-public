// One part of a board as it is drawn. A number can be pressed: where it comes from.
import { useState } from "react";
import { IconButton, Line } from "../kit/parts";
import { Select } from "../kit/Select";
import { written, type Shown } from "./compute";
import type { Part } from "./spec";

export interface PartActs {
  /** The person's answer about a column that reads two ways. */ answer: (column: string, what: "number" | "date", pick: "a" | "b") => void;
  /** A line the person says is a total. */ leave: (column: string, key: string) => void;
  /** Another column for the one that is gone. */ rename: (from: string, to: string) => void;
  chat: (part: Part, shown: Shown) => void;
}

export function Draw({ part, shown, currency, hide, readAt, acts, common = [], change = null }: { part: Part; shown: Shown; currency?: string; hide: boolean; readAt: string; acts: PartActs; /** Said once over the board. */ common?: string[]; change?: string | null }) {
  const [from, setFrom] = useState(false);
  const unit = part.type === "number" || part.type === "chart" ? part.unit : undefined;
  const value = (n: number | null) => (hide ? "•••" : written(n, unit, currency));
  return (
    <section className="board-part" data-type={part.type} data-wide={part.wide || part.type === "table" || undefined} aria-label={part.title}>
      <header>
        <h3>{part.title}</h3>
        {"from" in shown && <span className="board-i"><IconButton dense icon="info" label={`Where ${part.title} comes from`} aria-expanded={from} onClick={() => setFrom((v) => !v)} /></span>}
      </header>
      {shown.type === "number" && <>
        <p className="board-big" data-empty={shown.value === null || undefined}>{value(shown.value)}</p>
        {change && <p className="fine">{change}</p>}
        {part.type === "number" && part.against !== undefined && shown.value !== null && !hide && <>
          <Line max={Math.abs(part.against) || 1} value={Math.max(0, shown.value)} label={`${part.title} of ${written(part.against, unit, currency)}`} />
          <p className="fine">{Math.round((shown.value / (part.against || 1)) * 100)}% of {written(part.against, unit, currency)}</p>
        </>}
      </>}
      {shown.type === "chart" && <Chart shown={shown} shape={part.type === "chart" ? part.shape : "bars"} over={part.type === "chart" && part.along.step === "month"} names={part.type === "chart" ? part.names : undefined} value={value} />}
      {shown.type === "table" && <div className="board-scroll"><table>
        <thead><tr>{shown.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{shown.rows.map((row, i) => <tr key={i}>{row.map((cell, at) => <td key={at} data-number={typeof cell === "number" || undefined}>{cell === null ? "" : typeof cell === "number" ? written(cell, "plain", currency) : cell}</td>)}</tr>)}</tbody>
      </table>{shown.more > 0 && <p className="fine">{shown.more} more in the file</p>}{shown.rows.length === 0 && <p className="fine">No rows fit.</p>}</div>}
      {shown.type === "note" && <p>{shown.text}</p>}
      {"from" in shown && shown.from.warn?.map((w) => <p key={w} className="board-warn">{w}</p>)}
      {"from" in shown && shown.from.maybe?.slice(0, 3).map((m, i) => <p key={`${m.key}|${i}`} className="board-maybe">
        The line {m.line || "without a name"} ({written(m.value, "plain", currency)}) equals the lines above it. A total?
        <button type="button" className="link" onClick={() => acts.leave(m.column, m.key)}>Leave it out</button>
      </p>)}
      {shown.type === "ask" && <div className="board-ask" role="group" aria-label={`How ${shown.column} is read`}>
        <p>The column {shown.column} can be read two ways, for example “{shown.example}”.</p>
        {shown.what === "number"
          ? <><button type="button" onClick={() => acts.answer(shown.column, "number", "a")}>{shown.example} is in thousands</button><button type="button" onClick={() => acts.answer(shown.column, "number", "b")}>{shown.example} has decimals</button></>
          : <><button type="button" onClick={() => acts.answer(shown.column, "date", "a")}>Day first</button><button type="button" onClick={() => acts.answer(shown.column, "date", "b")}>Month first</button></>}
      </div>}
      {shown.type === "broken" && <div className="board-broken" role="alert">
        <p>{shown.why}</p>
        {shown.missing && <Select label="Read another column instead" value="" placeholder="Read another column instead…" onChange={(to) => to && acts.rename(shown.missing!.column, to)}
          choices={shown.missing.headers.map((h) => ({ id: h, label: h }))} />}
      </div>}
      {"from" in shown && shown.from.notes.some((n) => !common.includes(n)) && <p className="board-notes">{shown.from.notes.filter((n) => !common.includes(n)).join(" · ")}</p>}
      {from && "from" in shown && <div className="board-from">
        <dl>
          <dt>Sheet</dt><dd>{shown.from.sheet}</dd>
          <dt>Worked out as</dt><dd>{shown.from.rule}</dd>
          <dt>Rows used</dt><dd>{shown.from.rows}{shown.from.skipped ? `, ${shown.from.skipped} without a number left out` : ""}</dd>
          <dt>Read</dt><dd>{readAt}</dd>
        </dl>
        <button type="button" className="link" onClick={() => acts.chat(part, shown)}>Chat about it</button>
      </div>}
    </section>
  );
}

function Chart({ shown, shape, over, names, value }: { shown: Extract<Shown, { type: "chart" }>; shape: "bars" | "line"; over: boolean; names?: string[]; value: (n: number) => string }) {
  const points = shown.points, most = Math.max(1, ...points.flatMap((p) => [Math.abs(p.value), Math.abs(p.also ?? 0)]));
  if (!points.length) return <p className="fine">No rows to draw.</p>;
  if (shape === "line") {
    const at = (i: number, v: number) => `${points.length === 1 ? 300 : (i / (points.length - 1)) * 580 + 10},${130 - (v / most) * 110}`;
    return <figure className="board-line">
      <svg viewBox="0 0 600 150" role="img" aria-label={points.map((p) => `${p.label} ${value(p.value)}`).join(", ")}><polyline points={points.map((p, i) => at(i, p.value)).join(" ")} />{points.map((p, i) => <circle key={p.label} cx={at(i, p.value).split(",")[0]} cy={at(i, p.value).split(",")[1]} r="4"><title>{`${p.label}: ${value(p.value)}`}</title></circle>)}</svg>
      <figcaption><span>{points[0]!.label}</span><span>{points.at(-1)!.label}</span></figcaption>
    </figure>;
  }
  // Over the months: columns side by side. By names: a list, the largest first.
  if (over) {
    const two = points.some((p) => p.also !== undefined), said = (p: (typeof points)[number]) => `${p.label}: ${names?.[0] ? `${names[0]} ` : ""}${value(p.value)}${p.also === undefined ? "" : `, ${names?.[1] ?? ""} ${value(p.also)}`}`;
    return <figure className="board-columns">
      <ol>{points.map((p) => <li key={p.label} title={said(p)} aria-label={said(p)}>
        {!two && points.length <= 6 && <b>{value(p.value)}</b>}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <rect x={two ? 12 : 22} width={two ? 36 : 56} y={100 - (Math.abs(p.value) / most) * 100} height={(Math.abs(p.value) / most) * 100} data-below={p.value < 0 || undefined} />
          {p.also !== undefined && <rect x="52" width="36" y={100 - (Math.abs(p.also) / most) * 100} height={(Math.abs(p.also) / most) * 100} data-second="" />}
        </svg>
        <span>{p.label}</span>
      </li>)}</ol>
      {two && names && <figcaption><span><i />{names[0]}</span><span><i data-second="" />{names[1]}</span></figcaption>}
    </figure>;
  }
  return <ul className="board-bars">
    {points.map((p) => <li key={p.label}><span className="ellipsis" title={p.label}>{p.label}</span><Line meter max={most} value={Math.abs(p.value)} data-below={p.value < 0 || undefined} label={`${p.label}: ${value(p.value)}`} /><b>{value(p.value)}</b></li>)}
  </ul>;
}
