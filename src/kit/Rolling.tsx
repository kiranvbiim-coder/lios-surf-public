import { useRef } from "react";
import "./rolling.css";

/** An amount or a time whose digits roll when it really became another one: only the digits that changed, once, and never when it is drawn for the first time. What is read, copied and
 *  heard is the text itself; the old digit is drawn by the style alone. */
export function Rolling({ children: text }: { children: string }) {
  const last = useRef({ text, was: text, turn: 0 });
  if (last.current.text !== text) last.current = { text, was: last.current.text, turn: last.current.turn + 1 };
  const { was, turn } = last.current;
  if (turn === 0) return text;
  // Compared from the end: the cents stand under the cents also when the amount gets a digit more.
  const old = (i: number) => was[was.length - text.length + i];
  return <span className="rolling">{[...text].map((c, i) => (/\d/.test(c) && old(i) !== c ? <span key={`${i}:${turn}`} data-was={/\d/.test(old(i) ?? "") ? old(i) : ""}>{c}</span> : c))}</span>;
}
