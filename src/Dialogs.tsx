import { askWords } from "./chat/askWords";
import { composing } from "./composing";
import { AskedBy } from "./chat/askedBy";
import { newLook } from "./newlook/look";
import "./newlook/poses";
import { CutOff, isCutOff } from "./chat/CutOff";
import { AskCard, isAskCard } from "./chat/AskCard";
import { FormDialog } from "./Form";
import { Icon } from "./icons";
import { plainTool, type ModuleName, type StepTool } from "./steps";
import { brand } from "./brand";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { noteShown } from "./answerTrace";
import { CardRest, TakesFocus, takesFocusNow } from "./cardRest";
import type { Dialog, DialogAnswer } from "./ipc";
import { TeamCard } from "./Team";
import { useAltKey } from "./useAltKey";
import { answered, answersOf, initialPicks, pick, timeLeft, timeOver } from "./askLogic";

/** `note`: said on the card, after an answer that was not taken. `draft`: that answer, so what the person wrote or chose is still there. */
export interface Pending { id: string; dialog: Dialog; note?: string; draft?: DialogAnswer; /** When it came; it may have waited behind another. */ at?: number; /** The number of the engine that asks; none for a Suite's page. */ run?: number }

/** What of a refused answer may stay for the card drawn again. Never anything from a card that asks for a secret. */
export const keepable = (d: Dialog, answer: DialogAnswer): DialogAnswer | undefined =>
  (d.type === "input" && d.secret) || (d.type === "form" && /type\s*=\s*["']?password/i.test(d.html)) ? undefined : answer;

/** When the question on the card came: the engine's clock runs from there. */
const CameAt = createContext<number | null>(null);
/** How long the question is there already, told again twice a second while it has a clock. */
function useWaited(timeoutMs: number | undefined): number {
  const came = useContext(CameAt), [drawn] = useState(() => Date.now()), [now, setNow] = useState(drawn);
  useEffect(() => { if (!timeoutMs) return; const id = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(id); }, [timeoutMs]);
  return now - (came ?? drawn);
}
function Clock({ d }: { d: Extract<Dialog, { type: "ask" | "select" | "confirm" | "input" }> }) {
  const left = timeLeft(d.timeoutMs, useWaited(d.timeoutMs), d.type);
  // The AI's own questions keep the role they had in 17.1 (tests/chat/as-main.json).
  return left && <p className="fine" role={d.type === "ask" ? "status" : "timer"} data-testid="ask-clock">{left}</p>;
}

/** The engine ends its details with the command or the file's content under a label of its own line; those lines are quoted text, never labels. */
const quotedFrom = (body: string[]) => { const at = body.findIndex((l) => /^(Command|Content|Code|Input):$/.test(l)); return at < 0 ? body.length : at + 1; };

/** One line of the engine's prompt: its label ("Command:") is quieter than what it names, as the engine's own dialog draws it. */
function PromptLine({ line }: { line: string }) {
  const m = /^([A-Za-z][\w -]{0,30}:)(\s.*)?$/.exec(line);
  return m ? <><span className="prompt-label">{m[1]}</span>{m[2]}</> : <>{line}</>;
}

/** The engine's own approval prompt: `Allow tool: <name>`, the details it gives and the answers it offers (masked by the host). The host adds
 *  the line about Undo; this window says over it, in plain words, what the prompt asks. The safe answer has the focus. */
export function Approval({ d, tool, who, answer }: { d: Extract<Dialog, { type: "approval" }>; /** The step that waits for this answer. */ tool?: StepTool; /** Who asks, where it stands in the card's first line. */ who?: ReactNode; answer: (a: DialogAnswer) => void }) {
  const takes = useContext(TakesFocus);
  const shown = plainTool(d.tool); // a server of the person's own: "mine: tool_0", not the engine's wire name
  const named = (text: string) => brand(shown === d.tool ? text : text.split(d.tool).join(shown));
  const [title, ...body] = named(d.detail).trimEnd().split("\n");
  const isNo = (option: string) => option.toLowerCase() === "deny";
  const no = d.options.find(isNo);
  const plain = askWords(d, tool);
  const choose = (option: string) => answer({ type: "value", value: option });
  return (
    <div className="dialog approval card" role="alertdialog" aria-label={title} aria-modal="false" aria-live="assertive" onKeyDown={(e) => { if (e.key === "Escape" && no) choose(no); }}>
      <div className="ask-plain" data-added="" data-lost={plain.lost || undefined}>
        {who ? <div className="ask-who"><p className="ask-grave">{plain.lost && <Icon name="warning" size={16} />}{plain.grave}</p>{who}</div> : <p className="ask-grave">{plain.lost && <Icon name="warning" size={16} />}{plain.grave}</p>}
        <h3>{plain.title}</h3>
        {plain.what && <p>{plain.what}</p>}
      </div>
      <div className="dialog-title">{title}</div>
      {body.length > 0 && <pre tabIndex={0} aria-label="What it will do">{body.map((line, i) => <span key={i}>{i < quotedFrom(body) ? <PromptLine line={line} /> : line}{"\n"}</span>)}</pre>}
      {d.card && !d.card.undoable && (d.tool === "write" || d.tool === "edit") && <p className="fine">No copy can be kept, so this change will have no Undo.</p>}
      <div className="dialog-actions wrap">
        {d.options.map((option) => (
          <button key={option} className={isNo(option) ? "deny" : / for this session$/.test(option) ? "" : "allow"} autoFocus={takes && isNo(option)} onClick={() => choose(option)}>{named(option)}</button>
        ))}
      </div>
    </div>
  );
}

function Text({ title, secret, prefill, placeholder, multiline, enterSends, clock, draft, keep, answer }: { title: string; enterSends?: boolean; clock?: ReactNode; secret?: boolean; prefill?: string; placeholder?: string | null; multiline?: boolean; draft?: DialogAnswer; keep?: (a: DialogAnswer) => void; answer: (a: DialogAnswer) => void }) {
  const takes = useContext(TakesFocus);
  const [value, setValue] = useState(draft?.type === "value" ? draft.value : prefill ?? "");
  useEffect(() => keep?.({ type: "value", value }), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="dialog" role="dialog" aria-label={title} onKeyDown={(e) => { if (e.key === "Escape") answer({ type: "cancel" }); }}>
      <div className="dialog-title">{brand(title)}</div>
      {multiline
        ? <textarea rows={8} value={value} autoFocus={takes} placeholder={placeholder ?? undefined} onKeyDown={(e) => { if (enterSends && e.key === "Enter" && !e.shiftKey && !composing(e)) { e.preventDefault(); answer({ type: "value", value }); } }} onChange={(e) => setValue(e.target.value)} />
        : <input type={secret ? "password" : "text"} value={value} autoFocus={takes} autoComplete="off" placeholder={placeholder ?? undefined} onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) answer({ type: "value", value }); }} onChange={(e) => setValue(e.target.value)} />}
      {enterSends && <p className="fine">Enter sends it. Shift+Enter starts a new line.</p>}
      {clock}
      <div className="dialog-actions">
        <button className="allow" onClick={() => answer({ type: "value", value })}>Submit</button>
        <button onClick={() => answer({ type: "cancel" })}>Cancel</button>
      </div>
    </div>
  );
}

/** The engine's choice, drawn as it asks: a list with a one-line description under an option, a radio list that starts on the option
 *  it names, or a checkbox list where each press toggles that option (the engine asks again with the new ticks) and the options after
 *  the ticked ones are actions. Escape or Cancel dismisses it. */
export function Choice({ d, answer }: { d: Extract<Dialog, { type: "select" }>; answer: (a: DialogAnswer) => void }) {
  const takes = useContext(TakesFocus);
  const marked = d.marker ? (d.markable ?? d.options.length) : 0;
  const checked = new Set(d.checked ?? []);
  return (
    <div className="dialog" role="dialog" aria-label={d.title} onKeyDown={(e) => { if (e.key === "Escape") answer({ type: "cancel" }); }}>
      <div className="dialog-title">{brand(d.title)}</div>
      <div className="choices" role={d.marker === "checkbox" ? "group" : "radiogroup"}>
        {d.options.map((o, i) => {
          const mark = i < marked ? (d.marker === "checkbox" ? (checked.has(i) ? "☑" : "☐") : checked.has(i) || d.initialIndex === i ? "◉" : "○") : null;
          const detail = d.details?.[i];
          return (
            <button key={`${i}-${o}`} className={`choice ${i >= marked && d.marker ? "action" : ""}`} autoFocus={takes && i === (d.initialIndex ?? 0)}
              role={mark === null ? undefined : d.marker === "checkbox" ? "checkbox" : "radio"} aria-checked={mark === null ? undefined : mark === "☑" || mark === "◉"}
              onClick={() => answer({ type: "value", value: o })}>
              {mark !== null && <span className="choicemark" aria-hidden>{mark}</span>}
              <span className="choicetext"><span>{brand(o)}</span>{detail && <span className="fine choicedetail">{brand(detail)}</span>}</span>
            </button>
          );
        })}
      </div>
      <Clock d={d} />
      <div className="dialog-actions"><button onClick={() => answer({ type: "cancel" })}>Cancel</button></div>
    </div>
  );
}

/** The engine's own questions: choices (one or several) with descriptions, the recommended one marked, free text beside them, and the
 *  engine's clock when it has one. */
export function AskDialog({ d, draft, keep, answer }: { d: Extract<Dialog, { type: "ask" }>; draft?: DialogAnswer; /** What is chosen and typed, told at each change. */ keep?: (a: DialogAnswer) => void; answer: (a: DialogAnswer) => void }) {
  const takes = useContext(TakesFocus);
  const was = draft?.type === "answers" ? draft.answers : null;
  const [picks, setPicks] = useState(() => (was ? d.questions.map((q) => was.find((a) => a.id === q.id)?.selectedOptions ?? []) : initialPicks(d.questions)));
  const [typed, setTyped] = useState<string[]>(() => d.questions.map((q) => was?.find((a) => a.id === q.id)?.customInput ?? ""));
  useEffect(() => keep?.({ type: "answers", answers: d.questions.map((q, i) => ({ id: q.id, selectedOptions: picks[i] ?? [], customInput: typed[i] })) }), [picks, typed]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="dialog ask" role="dialog" aria-label={d.questions.length === 1 ? d.questions[0].question : `${d.questions.length} questions`} onKeyDown={(e) => { if (e.key === "Escape") answer({ type: "cancel" }); }}>
      {d.questions.map((q, i) => {
        const shown = q.options.find((o) => picks[i]?.includes(o.label) && o.preview)?.preview;
        return (
          <fieldset key={q.id} className="askq">
            {q.header && <legend className="fine">{brand(q.header)}</legend>}
            <div className="dialog-title">{brand(q.question)}</div>
            <div className="choices" role={q.multi ? "group" : "radiogroup"}>
              {q.options.map((o, k) => {
                const on = picks[i]?.includes(o.label) ?? false;
                return (
                  <button key={`${k}-${o.label}`} className="choice" role={q.multi ? "checkbox" : "radio"} aria-checked={on} autoFocus={takes && i === 0 && k === (q.recommended ?? 0)}
                    onClick={() => setPicks((all) => all.map((p, j) => (j === i ? pick(q, p, o.label) : p)))}>
                    <span className="choicemark" aria-hidden>{q.multi ? (on ? "☑" : "☐") : on ? "◉" : "○"}</span>
                    <span className="choicetext"><span>{brand(o.label)}{q.recommended === k && <span className="fine"> (recommended)</span>}</span>{o.description && <span className="fine choicedetail">{brand(o.description)}</span>}</span>
                  </button>
                );
              })}
            </div>
            {shown && <pre className="stepcode askpreview" data-testid="ask-preview">{brand(shown)}</pre>}
            <input type="text" aria-label="Something else" placeholder="Or write your own answer" value={typed[i]} autoComplete="off"
              onChange={(e) => setTyped((all) => all.map((t, j) => (j === i ? e.target.value : t)))} />
          </fieldset>
        );
      })}
      <Clock d={d} />
      <div className="dialog-actions">
        <button className="allow" disabled={!answered(d.questions, picks, typed)} onClick={() => answer({ type: "answers", answers: answersOf(d.questions, picks, typed) })}>Submit</button>
        <button onClick={() => answer({ type: "cancel" })}>Skip</button>
      </div>
    </div>
  );
}

export function DialogView({ pending, tool, answer, projectId = null, modules }: { pending: Pending; tool?: StepTool; projectId?: string | null; modules?: ModuleName[]; answer: (a: DialogAnswer, note?: string) => void }) {
  const [rest] = useState(() => new CardRest(Date.now()));
  const [takes] = useState(takesFocusNow);
  useEffect(() => noteShown(pending.id), [pending.id]);
  // A question of the AI can be folded to one line, to read the chat behind it; its answers stay as they were chosen. No card of the app itself can.
  const [folded, setFolded] = useState(false), opens = useRef<HTMLButtonElement>(null), over = pending.at !== undefined && "timeoutMs" in pending.dialog && !!pending.dialog.timeoutMs && Date.now() - pending.at >= pending.dialog.timeoutMs, folds = !over && (pending.dialog.type === "ask" || pending.dialog.type === "form");
  useAltKey("KeyH", folds ? () => setFolded((f) => !f) : null);
  useEffect(() => { if (folded) opens.current?.focus(); }, [folded]);
  const inCard = newLook() && (pending.dialog.type === "approval" || isAskCard(pending.dialog));
  const keep = (held: boolean, e: SyntheticEvent) => { if (held) { e.preventDefault(); e.stopPropagation(); } };
  return (
    <TakesFocus.Provider value={takes}>
      <div className="card-rest" onClickCapture={(e) => keep(rest.click(e.nativeEvent, Date.now()), e)} onKeyDownCapture={(e) => keep(rest.keyDown(e.nativeEvent, Date.now()), e)}>
        {pending.note && <p className="fine card-note" role="alert">{pending.note}</p>}
        {!inCard && <AskedBy d={pending.dialog} modules={modules} />}
        {"to" in pending.dialog && pending.dialog.to && <p className="to-whom"><strong>To {brand(pending.dialog.to.name)}:</strong> {brand(pending.dialog.to.text)}</p>}
        {folds && <button ref={opens} type="button" className="link fold-question" data-added="" title="Alt+H" aria-expanded={!folded} onClick={() => setFolded(!folded)}>{folded ? "A question waits for you. Open it" : "Fold it away to read the chat"}</button>}
        <div className="question-inside" hidden={folded}><CameAt.Provider value={pending.at ?? null}><DialogOf pending={pending} tool={tool} answer={answer} projectId={projectId} who={inCard ? <AskedBy d={pending.dialog} modules={modules} /> : undefined} /></CameAt.Provider></div>
      </div>
    </TakesFocus.Provider>
  );
}

/** A question whose time ran out, most of all while it waited behind another: the engine has gone on, so nothing is left to answer. The card goes with the engine's own word; should that not come (the computer slept), Close takes it away, as a no. An ask has no Close: there a no would stop the turn. */
const TimeOver = ({ title, words, close }: { title: string; words: string; close?: () => void }) => <div className="dialog" role="status" aria-label={title}><div className="dialog-title">{brand(title)}</div><p>{words}</p>{close && <div className="dialog-actions"><button onClick={close}>Close</button></div>}</div>;

function DialogOf({ pending, tool, answer, projectId, who }: { pending: Pending; tool?: StepTool; who?: ReactNode; projectId: string | null; answer: (a: DialogAnswer) => void }) {
  const takes = useContext(TakesFocus);
  // Half an answer stays with its card in its chat while that one is out of sight. Written into the card itself: nothing has to be drawn again,
  // and the card drawn for it elsewhere in the same moment reads it. Never what was typed into a secret field (`keepable`).
  const keep = (a: DialogAnswer) => { pending.draft = keepable(pending.dialog, a); };
  const d = pending.dialog, timeoutMs = "timeoutMs" in d ? d.timeoutMs : undefined, waited = useWaited(timeoutMs), [before] = useState(waited);
  // A form sends itself a moment before its time (Form.tsx), so only one that came too late is over.
  if (timeoutMs && "timeoutMs" in d && (d.type === "form" ? before : waited) >= timeoutMs) return <TimeOver title={d.type === "ask" ? d.questions[0]?.question ?? "Questions" : d.type === "form" ? "Questions" : d.title} words={timeOver(d.type)} close={d.type === "ask" || d.type === "form" ? undefined : () => answer({ type: "cancel" })} />;
  if (isAskCard(d)) return <AskCard d={d as Extract<Dialog, { type: "select" | "confirm" }>} who={who} answer={answer} />;
  switch (d.type) {
    case "approval": return <Approval d={d} tool={tool} who={who} answer={answer} />;
    case "select": return isCutOff(d) ? <CutOff d={d} answer={answer} /> : <Choice d={d} answer={answer} />;
    case "confirm":
      return (
        <div className="dialog" role="dialog" aria-label={d.title} onKeyDown={(e) => { if (e.key === "Escape") answer({ type: "cancel" }); }}>
          <div className="dialog-title">{brand(d.title)}</div>
          <p>{brand(d.message)}</p>
          <Clock d={d} />
          <div className="dialog-actions">
            <button className="allow" onClick={() => answer({ type: "confirm", confirmed: true })}>Yes</button>
            <button autoFocus={takes} onClick={() => answer({ type: "confirm", confirmed: false })}>No</button>
            <button onClick={() => answer({ type: "cancel" })}>Cancel</button>
          </div>
        </div>
      );
    case "input": return <Text title={d.title} secret={d.secret} placeholder={d.placeholder} clock={<Clock d={d} />} draft={pending.draft} keep={keep} answer={answer} />;
    case "ask": return <AskDialog d={d} draft={pending.draft} keep={keep} answer={answer} />;
    case "team": return <TeamCard key={pending.id} d={d} draft={pending.draft} keep={keep} answer={answer} />;
    case "form": return <FormDialog key={pending.id} id={`${pending.run ?? ""}:${pending.id}`} html={d.html} timeoutMs={d.timeoutMs && d.timeoutMs - before} projectId={projectId} answer={answer} />;
    case "editor": return <Text title={d.title} prefill={d.prefill} multiline enterSends={d.enterSends} draft={pending.draft} keep={keep} answer={answer} />;
  }
}
