import "../chat/step-light.css";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../icons";
import "./work.css";

// What a piece of work is shown with: its steps, a question about it, what it made and what it changed.

export type StepState = "done" | "running" | "next" | "failed" | "waits" | "group";
const SIGN: Record<StepState, IconName | null> = { done: "check", group: "check", failed: "x", waits: "shield", running: null, next: null };
const SPOKEN: Record<StepState, string> = { done: "Done", group: "Done", failed: "Did not work", waits: "Needs your yes", running: "Working", next: "Still to come" };

/** One step: a bare line, and while it runs a box with the one light that goes round it. A press opens what is inside. It is the same element in every state, so a step
 *  that ends keeps its place, the keyboard and what was opened. `time`: "4 s", "0:42". `live`: the one line that says what it does this moment, or why it did not work. */
export function Step({ state, title, time, live, open = false, onToggle, ends, children }: { state: StepState; title: ReactNode; time?: string; live?: string | null; open?: boolean; onToggle?: () => void; /** What can be done with it, under the line. */ ends?: ReactNode; children?: ReactNode }) {
  const sign = SIGN[state], inside = <>
    <span className="k-step-sign" aria-hidden="true">{state === "running" ? <i className="k-live" /> : sign ? <Icon name={sign} size={16} /> : <i className="k-still" />}{onToggle && state !== "running" && <Icon name="chevronRight" size={16} className="k-turns" />}</span>
    <span className="k-step-title"><span className="sr-only">{SPOKEN[state]}: </span>{title}</span>
    {time && <time className="k-figure">{time}</time>}
  </>;
  return (
    <div className={`k-step s-${state}`} data-open={open || undefined}>
      {state === "running" && <i className="k-beam" aria-hidden="true" />}
      {onToggle ? <button type="button" className="k-step-line" aria-expanded={open} onClick={onToggle}>{inside}</button> : <div className="k-step-line">{inside}</div>}
      {live && !open && <p className="k-step-live">{live}</p>}
      {ends}
      {open && <div className="k-step-in">{children}</div>}
    </div>
  );
}

/** The exact thing: a path, a command, a value before and after. Letter by letter, never cut; a long one scrolls inside. */
export const Exact = ({ children, label }: { children: ReactNode; label?: string }) => <pre className="k-exact" tabIndex={0} aria-label={label}>{children}</pre>;

/** What the AI needs from the person, always in the same order: how grave, what will happen, the exact thing, the way back, the answers. Its glass is amber: the only amber there is. */
export function Question({ kind = "yes", grave, title, exact, back, answers, children, role = "group", foot, ...rest }: { kind?: "yes" | "lost"; grave?: string; title: string; exact?: ReactNode; back?: string | null; answers: ReactNode; /** What is to be chosen or written. */ children?: ReactNode; role?: "group" | "dialog" | "alertdialog"; /** A quiet word at the end, a clock. */ foot?: ReactNode; onKeyDown?: (e: React.KeyboardEvent) => void; "aria-live"?: "assertive"; "data-testid"?: string }) {
  return <section {...rest} className={`k-question ${kind}`} role={role} aria-modal={role === "group" ? undefined : false} aria-label={title}><div className="k-question-in">
    {grave && <p className="k-grave">{kind === "lost" && <Icon name="warning" size={16} />}{grave}</p>}
    <h3>{title}</h3>
    {exact}{children}
    {back && <p className="k-back">{back}</p>}
    <div className="k-actions">{answers}</div>{foot}
  </div></section>;
}

export interface DiffLine { kind?: "added" | "removed"; at: number | string; text: string }
/** What changes in a file: signs and colour, and the words for them to a screen reader. */
export function Diff({ file, where, icon = "file", lines }: { file: string; where?: string; icon?: IconName; lines: readonly DiffLine[] }) {
  return (
    <figure className="k-diff" aria-label={`Changes in ${file}`}>
      <figcaption><Icon name={icon} size={16} /><strong>{file}</strong>{where && <span>{where}</span>}</figcaption>
      <div className="k-diff-lines" tabIndex={0}>{lines.map((l, i) => <div key={i} className={l.kind}><span>{l.at}</span><span aria-hidden="true">{l.kind === "added" ? "+" : l.kind === "removed" ? "−" : ""}</span><code>{l.kind && <span className="sr-only">{l.kind}: </span>}{l.text}</code></div>)}</div>
    </figure>
  );
}

interface Spot { left: number; top: number; maxWidth?: number }
/** Where a one-line tip can stand without lying on somebody's words: above, below, right, left, in this order. Where all are taken it is made as narrow as the wider gap beside it. */
function freePlace(at: HTMLElement, tip: HTMLElement): Spot {
  const a = at.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, gap = 6, wide = window.innerWidth - 8, middle = Math.max(8, Math.min(a.left + a.width / 2 - w / 2, wide - w)), beside = a.top + a.height / 2 - h / 2;
  const places: Spot[] = [{ left: middle, top: a.top - h - gap }, { left: middle, top: a.bottom + gap }, { left: a.right + gap, top: beside }, { left: a.left - w - gap, top: beside }];
  const area = at.closest("table, section, article, main") ?? document.body, words: DOMRect[] = [], walk = document.createTreeWalker(area, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent!.trim() && !at.contains(n)) { range.selectNodeContents(n); words.push(...range.getClientRects()); }
  const free = (p: Spot) => p.top >= 8 && p.left >= 8 && p.left + w <= wide && p.top + h <= window.innerHeight - 8 && !words.some((r) => r.left < p.left + w && r.right > p.left && r.top < p.top + h && r.bottom > p.top);
  const found = places.find(free);
  if (found) return found;
  const row = words.filter((r) => r.top < beside + h && r.bottom > beside);
  const from = Math.max(8, ...row.filter((r) => r.right <= a.left).map((r) => r.right + gap)), to = Math.min(wide, ...row.filter((r) => r.left >= a.right).map((r) => r.left - gap));
  const left = a.left - gap - from, right = to - a.right - gap, room = Math.max(left, right);
  return room < 96 ? places[0] : left >= right ? { left: a.left - gap - Math.min(w, room), top: beside, maxWidth: room } : { left: a.right + gap, top: beside, maxWidth: room };
}
/** One line about a thing, under the pointer or the keyboard. `source`: a figure that came from a file; it is underlined, and a press opens that file. */
export function Tip({ says, where, children, source = false, onOpen, shown: led }: { says: string; /** The place in it ("page 1"): stays whole when the name of a file has to be cut. */ where?: string; children: ReactNode; source?: boolean; onOpen?: () => void; /** Always there, for a picture. */ shown?: boolean }) {
  const [over, setOver] = useState(false), [place, setPlace] = useState<Spot | null>(null);
  const at = useRef<HTMLElement>(null), tip = useRef<HTMLSpanElement>(null), wait = useRef(0);
  const shown = led ?? over;
  const show = () => { wait.current = window.setTimeout(() => setOver(true), 200); }, hide = () => { window.clearTimeout(wait.current); setOver(false); };
  useEffect(() => () => window.clearTimeout(wait.current), []);
  useLayoutEffect(() => { if (!shown) { setPlace(null); return; } const put = () => { if (at.current && tip.current) setPlace(freePlace(at.current, tip.current)); }; put(); if (led) void document.fonts.ready.then(put); window.addEventListener("scroll", hide, true); return () => window.removeEventListener("scroll", hide, true); }, [shown, led]);
  const hold = { ref: at as never, onPointerEnter: show, onPointerLeave: hide, onFocus: () => setOver(true), onBlur: hide, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Escape" && over) { e.stopPropagation(); hide(); } } };
  return <>
    {source ? <button type="button" className="k-source" aria-label={`${typeof children === "string" ? children : "Figure"}, from ${says}${where ? `, ${where}` : ""}`} {...hold} onClick={onOpen}>{children}</button> : <span className="k-tip-at" {...hold}>{children}</span>}
    {shown && createPortal(<span ref={tip} role="tooltip" className="k-tip" style={place ?? { left: 0, top: 0, visibility: "hidden" }}><span>{says}</span>{where && `, ${where}`}</span>, document.body)}
  </>;
}
