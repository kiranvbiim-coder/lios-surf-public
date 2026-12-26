import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { brand } from "../brand";
import type { Dialog, DialogAnswer } from "../ipc";
import { TakesFocus } from "../cardRest";
import "./askCard.css";

type Asked = Extract<Dialog, { type: "select" | "confirm" }>;
/** A question of LiOS-Surf itself about one step (the host sets `kind`; words of a title prove nothing). */
export const isAskCard = (d: Dialog): boolean => (d.type === "select" || d.type === "confirm") && d.kind === "folder";

/** The host's words in three parts: the question, what it is about, and why it is asked. Whatever is not known to be one of them stays with the step, so nothing is lost. */
export function askParts(d: Asked): { title: string; step: string; why: string } {
  const [first, ...rest] = (d.type === "confirm" ? `${d.title}\n\n${d.message}` : d.title).replace(/^LiOS-Surf asks, not the AI: /, "").split("\n\n");
  const why = rest.length > 1 ? rest.pop()! : "";
  return { title: first, step: rest.join("\n\n"), why };
}

/** Small, so that the chat stays readable: one question, the step in at most two lines, one line why, the answers in a row. "Show all" opens the whole step and the whole
 *  reason, which scroll inside the card. A no has the keyboard. */
export function AskCard({ d, who, answer }: { d: Asked; /** Who asks, in the card's first line. */ who?: ReactNode; answer: (a: DialogAnswer) => void }) {
  const takes = useContext(TakesFocus), { title, step, why } = askParts(d), [all, setAll] = useState(false), [cut, setCut] = useState(false);
  const stepBox = useRef<HTMLPreElement>(null), whyBox = useRef<HTMLParagraphElement>(null);
  // Offered only where something is not seen.
  useEffect(() => {
    const look = () => { if (!all) setCut([stepBox.current, whyBox.current].some((e) => !!e && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1))); };
    look();
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    if (stepBox.current) seen?.observe(stepBox.current);
    if (whyBox.current) seen?.observe(whyBox.current);
    return () => seen?.disconnect();
  }, [all, step, why]);
  const options = d.type === "confirm" ? ["Yes", "No"] : d.options, no = options.length - 1;
  const say = (at: number) => answer(d.type === "confirm" ? { type: "confirm", confirmed: at === 0 } : { type: "value", value: options[at] });
  return (
    <div className="dialog ask-card" data-all={all || undefined} role="dialog" aria-label={title} onKeyDown={(e) => { if (e.key === "Escape") answer({ type: "cancel" }); }}>
      {who}
      <h3>{brand(title)}</h3>
      {step && <pre ref={stepBox} tabIndex={all ? 0 : undefined} aria-label="What it will do">{brand(step)}</pre>}
      {why && <p ref={whyBox} className="ask-why">{brand(why)}</p>}
      <div className="dialog-actions">
        {options.map((o, i) => <button key={o} type="button" className={i === 0 ? "allow" : ""} autoFocus={takes && i === no} onClick={() => say(i)}>{brand(o)}</button>)}
        {(cut || all) && <button type="button" className="ask-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</button>}
      </div>
    </div>
  );
}
