import { useEffect, useState } from "react";
import { brand } from "./brand";
import { useExpandAll } from "./expandAll";
import { Icon } from "./icons";
import { Markdown } from "./Markdown";
import { thinkingLabel, thoughtLine, thoughtParts } from "./steps";

const noLink = () => {};

/** The model's reasoning, already masked by the host, as the engine's own terminal shows it: all of it, growing as text arrives (through the same Markdown as
 *  the answer), in the chat's own flow with no box that scrolls by itself; the chat follows its newest line. It stays open when it ends. Closed (by hand, or
 *  with the work shown short) the finished one says its first line and how long it took. Display only: nothing here is parsed or sent back. No text, no block:
 *  when the provider hides its reasoning nothing is invented. */
export function ThinkingBlock({ text, live, startedAt }: { text: string; live: boolean; startedAt?: number }) {
  const all = useExpandAll(), [asked, setAsked] = useState<{ open: boolean | null; turn: number }>({ open: null, turn: all.turn });
  const userOpen = asked.turn === all.turn ? asked.open : null;
  const [began] = useState(() => startedAt ?? Date.now());
  const [ended, setEnded] = useState<number | null>(null);
  useEffect(() => { if (!live && ended === null) setEnded(Date.now()); }, [live, ended]);
  const open = userOpen ?? (live || all.open);
  if (!text.trim()) return null;
  const label = thinkingLabel(live, (ended ?? Date.now()) - began), first = open || live ? "" : thoughtLine(brand(text), "first", 200);
  return (
    <div className="thinkblock" data-testid="thinking" data-state={live ? "live" : "done"}>
      <button className="stephead thinkhead" aria-expanded={open} onClick={() => setAsked({ open: !open, turn: all.turn })}>
        <span className={`stepmark ${live ? "spin" : ""}`} aria-hidden />
        {first && <span className="thinkfirst" data-added="">{first}</span>}
        <span className="thinktime">{label}</span>
        <Icon name="chevronRight" size={14} className={`chev ${open ? "open" : ""}`} />
      </button>
      {open && (
        <div className="thinkbody" data-testid="thinking-text">
          {thoughtParts(text).map((part, i, parts) => <Markdown key={i} text={part} onLink={noLink} writing={live && i === parts.length - 1} lines />)}
          {live && <span className="caret" aria-hidden>▍</span>}
        </div>
      )}
    </div>
  );
}
