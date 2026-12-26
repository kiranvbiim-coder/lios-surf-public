import { composing } from "./composing";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { Turn } from "./chatState";
import type { HistoryEntry } from "./ipc";
import { placeholder, startingLine } from "./composerLogic";
import { flushDrafts } from "./drafts";
import { Icon } from "./icons";
import { keepPlace } from "./readingPlace";
import type { ModuleName } from "./steps";
import { Transcript } from "./Transcript";
import { ux } from "./uxText";

/** A saved chat that is only read. `turns` is null while it is fetched. */
export interface Reading { projectId: string; sessionId: string; title: string; turns: Turn[] | null; /** The same as they came. */ entries?: HistoryEntry[]; problem: string | null }

/** Says that the chat the engine has open works on, or waits for the person, and takes them there. */
function WorkingElsewhere({ waits, writing = false, onBack }: { waits: boolean; writing?: boolean; onBack: () => void }) {
  return (
    <div className="banner read-bar" role="status">
      <span><i className={waits ? "chat-mark waits" : "chat-mark"} aria-hidden="true" />{waits ? (writing ? ux.otherChatWaitsWrite : ux.otherChatWaits) : writing ? ux.otherChatWorksWrite : ux.otherChatWorks}</span>
      <button className="btn" onClick={onBack}>{ux.goToIt}</button>
    </div>
  );
}

/** Puts the keyboard on the waiting card's safe answer: its No, the choice it starts on, or the field to fill in. */
export function focusCard() {
  const card = document.querySelector(".chat-open :is(.dialog, .k-question)");
  card?.querySelector<HTMLElement>(".deny, [data-safe], [aria-checked=true], input, textarea, .choice, :is(.dialog-actions, .k-actions) button:last-child")?.focus({ preventScroll: true });
}

/** An empty chat to write in while another works. Nothing is started: sending waits until the engine is free, and what is written is kept until then. */
export function NewChatBeside({ working, next = false, waits, text, onText, onSend, onBack, full = null, waiting = null, paused = false, onTakeBack }: {
  /** How many can be at work at once, where it is more than one: then a message can be sent now and waits for a place. */ full?: number | null; /** The message that waits. */ waiting?: string | null; paused?: boolean; onTakeBack?: () => void;
  working: boolean; /** It opens by itself as soon as the chat before it has. */ next?: boolean; waits: boolean; text: string; onText: (text: string) => void; onSend: () => void; onBack: () => void;
}) {
  const ready = (!working || full !== null) && !next && waiting === null && text.trim() !== "";
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; } }, [text]);
  return (
    <>
      <div className="scroll" data-testid="reading" />
      <div className="dock"><div className="col">
        {waiting !== null ? <div className="banner read-bar" role="status" data-testid="waits-for-room"><span><b className="ellipsis">{waiting}</b>{paused ? ux.startsAfterPause : ux.startsWhenDone(full ?? 1)}</span><button className="btn" onClick={onTakeBack}>{ux.takeItBack}</button></div>
          : next ? null : working && full !== null ? <div className="banner read-bar" role="status"><span>{ux.placesFull(full)}</span><button className="btn" onClick={onBack}>{ux.backToChat}</button></div>
          : working ? <WorkingElsewhere waits={waits} writing onBack={onBack} /> : <div className="banner read-bar" role="status"><span>{ux.otherChatDone}</span><button className="btn" onClick={onBack}>{ux.goToIt}</button></div>}
        <div className="composer">
          <div className="composer-ghost" aria-hidden="true" />
          <form onSubmit={(e) => { e.preventDefault(); if (ready) onSend(); }}>
            <div className="box-wrap"><textarea ref={box} rows={1} aria-label="Message" onBlur={flushDrafts} value={text} placeholder={placeholder(false, true, false)} onChange={(e) => onText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !composing(e)) { e.preventDefault(); if (ready) onSend(); } }} /></div>
            <div className="box-foot"><span className="under-box" /><button type="submit" className="send-round" aria-label="Send" title={working && full === null ? ux.sendWaits : "Send"} disabled={!ready}><Icon name="arrowUp" size={18} /></button></div>
          </form>
          {next && <p className="fine" role="status">{startingLine(true)}</p>}
        </div>
      </div></div>
    </>
  );
}

/** Another chat, read from its file while the engine works on its own. Where the message box would be, it says why there is none and how to go on. */
export function ReadChat({ reading, modules, working, next = false, waits, onBack, onOpen }: { reading: Reading; modules: ModuleName[]; working: boolean; /** It opens by itself as soon as the chat before it has. */ next?: boolean; waits: boolean; onBack: () => void; onOpen: () => void }) {
  // At its newest line, as an opened chat is.
  const scroll = useRef<HTMLDivElement | null>(null);
  const stand = useCallback((box: HTMLDivElement | null) => { scroll.current = box; return keepPlace(box); }, []);
  useLayoutEffect(() => { if (reading.turns && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [reading.turns]);
  return (
    <>
      <div className="scroll" data-testid="reading-scroll" ref={stand} key={reading.sessionId}>
        <section className="col" data-testid="reading">
          {reading.problem ? <p className="notice" role="alert">{reading.problem} {working ? ux.tryWhenDone : ux.tryOpening}</p>
            : reading.turns === null ? <p className="notice">{ux.openingChat}</p>
            : reading.turns.length === 0 ? <p className="notice">{ux.nothingSaid}</p>
            : <Transcript turns={reading.turns} modules={modules} projectId={reading.projectId} sessionId={reading.sessionId} />}
        </section>
      </div>
      <div className="dock"><div className="col">
        {next ? <div className="banner read-bar" role="status"><span>{ux.openingChat}</span></div> : working ? <WorkingElsewhere waits={waits} onBack={onBack} /> : <div className="banner read-bar" role="status"><span>{ux.savedChat}</span><button className="btn" onClick={onOpen}>{ux.openThisChat}</button></div>}
      </div></div>
    </>
  );
}
