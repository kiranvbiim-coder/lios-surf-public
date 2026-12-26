import { useEffect, useReducer, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Button, Face, Notice, useAct } from "../parts.tsx";
import { names, waitingWords } from "../words.ts";
import { DocEditor } from "./editor.ts";
import type { DocSource } from "./source.ts";
import { keysFor, Tools } from "./tools.tsx";
import { aiWords, docSaveWords, hereWords } from "./words.ts";

/** chat: the chat with the AI beside the document (LiOS-Surf's own). actions: what stands at the right of the bar (Share). */
export function DocumentScreen({ source, chat, actions, onReady }: { source: DocSource; chat?: ReactNode; actions?: ReactNode; onReady?: (e: DocEditor) => void }) {
  const [, again] = useReducer((n: number) => n + 1, 0), place = useRef<HTMLDivElement>(null), page = useRef<HTMLElement>(null), all = useRef<HTMLDivElement>(null), [doc, setDoc] = useState<DocEditor | null>(null);
  const [folded, setFolded] = useState(() => source.note("chat-folded") === "1"), act = useAct();
  useEffect(() => {
    const d = new DocEditor(source, place.current!, page.current!, again), stop = source.subscribe(again);
    setDoc(d); onReady?.(d);
    return () => { stop(); d.destroy(); };
  }, [source]);
  const people = source.people(), me = source.me(), waiting = source.waiting(), offline = waiting?.kind === "offline", save = source.save(), saved = docSaveWords(save, offline, people), ai = source.ai(), here = source.here().filter((h) => h.person !== me.id), hereText = hereWords(here.map((h) => h.person), people, me.id, offline);
  const fold = (to: boolean) => { setFolded(to); source.note("chat-folded", to ? "1" : ""); requestAnimationFrame(() => all.current?.querySelector<HTMLElement>(to ? ".fold button" : ".chat textarea, .chat input, .chat button")?.focus()); };
  /** F6 goes round: chat, tools, document. Escape leaves the text for the tools. */
  const keys = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j" && chat) { e.preventDefault(); fold(!folded); return; }
    const root = all.current!, stops = [root.querySelector<HTMLElement>(".chat textarea, .chat input, .fold button"), root.querySelector<HTMLElement>(".tb [tabindex='0']"), root.querySelector<HTMLElement>(".ProseMirror")].filter((x) => x !== null);
    if (e.key === "F6") { e.preventDefault(); const at = stops.findIndex((s) => s === document.activeElement || s.closest(".chat,.fold,.tb,.ProseMirror")?.contains(document.activeElement)), n = stops.length; stops[(at + (e.shiftKey ? n - 1 : 1)) % n]?.focus(); }
    else if (e.key === "Escape" && !e.nativeEvent.isComposing && (e.target as HTMLElement).classList.contains("ProseMirror")) { e.preventDefault(); root.querySelector<HTMLElement>(".tb [tabindex='0']")?.focus(); }
  };
  /** A click in the empty space under the last line goes on writing at the end. */
  const under = (e: MouseEvent) => {
    const v = doc?.editor.view;
    if (!doc || !v || doc.readOnly || v.composing || (e.target as HTMLElement).closest(".note,button,.ProseMirror > *") || e.clientY <= (v.dom.lastElementChild?.getBoundingClientRect().bottom ?? 0)) return;
    e.preventDefault(); v.focus(); doc.editor.commands.setTextSelection(v.state.doc.content.size);
  };
  return <div className={`docs${chat ? "" : " alone"}${folded ? " folded" : ""}`} ref={all} onKeyDown={keys}>
    {chat && (folded ? <aside className="fold"><button type="button" onClick={() => fold(false)} title={`Open the chat (${keysFor("J")})`} aria-label="Open the chat">Chat</button></aside>
      : <section className="chat" aria-label="Chat with the AI"><div className="t-row"><span className="t-grow" /><Button quiet title={`Hide the chat (${keysFor("J")})`} onClick={() => fold(true)}>Hide chat</Button></div>{chat}</section>)}
    <div className="sheetside">
      <header className="bar">
        <h1>{source.title()}</h1><span className={`state${saved.bad ? " bad" : saved.warn ? " warnt" : ""}`} data-save title={saved.text}>{saved.text}</span><span className="t-grow" />
        {ai && <><span className="state">{aiWords(ai)}</span><Button onClick={() => source.stopAi()} aria-label="Stop the AI">Stop</Button></>}
        <span className="faces" role="img" aria-label={hereText} title={hereText}>{(here.length ? here : [{ person: me.id }]).slice(0, 5).map((h) => <Face key={h.person} person={people.find((p) => p.id === h.person)} />)}{here.length > 5 && <span className="mut tiny">+{here.length - 5}</span>}</span>{actions}
      </header>
      {doc && <Tools editor={doc.editor} readOnly={doc.readOnly} can={source.host.can} undo={() => doc.undo()} redo={() => doc.redo()} />}
      <Said save={saved} here={hereText} ai={ai ? aiWords(ai) : ""} />
      <main className="page" ref={page} tabIndex={-1} onMouseDown={under}>
        {doc?.stopped && <Notice tone="bad" title="This version of LiOS can't show part of this document">You can read it, not change it here. Nothing is lost. Update LiOS to go on writing.</Notice>}
        {(save.at === "drive_full" || save.at === "not_saved") && <Notice tone="bad" title={save.at === "drive_full" ? "This computer's disk is full" : "Your last words are not saved"} actions={<Button main disabled={act.busy} onClick={() => void act.run(() => source.retrySave())}>Try saving again</Button>}>{save.at === "drive_full" ? "Your last sentence is on screen but not saved. Keep this window open and free some space." : `${save.why} Keep this window open.`}{act.error && <> {act.error}</>}</Notice>}
        {waiting && <Notice tone="warn" title={waitingWords(waiting).title}>{waitingWords(waiting).text}</Notice>}
        {source.checking() && <Notice title="Still checking this document">You can read and write. It is compared with another computer; until then, who wrote what is not certain.</Notice>}
        {(source.unread?.() ?? []).length > 0 && <Notice tone="warn" title="A part of this document can't be read here">{names(source.unread!(), people, me.id)} wrote something that this LiOS doesn't understand. It is left out, and what they wrote right after it may be missing too. If they have a newer LiOS, update yours.</Notice>}
        {source.notAdded().map((n) => <Notice key={n.id} tone="warn" title="Some of your words were not added" actions={<><Button onClick={() => void act.run(() => navigator.clipboard.writeText(n.words))}>Copy the words</Button><Button quiet onClick={() => source.dealtWith(n.id)}>Done</Button></>}>{n.why} Your words: <q>{n.words}</q></Notice>)}
        {doc?.lost.map((l) => <Notice key={l.id} tone="warn" title={l.by === me.id ? "Your words lost their place" : `${names([l.by], people, me.id)} wrote in a part you took away`} actions={<><Button onClick={() => doc.settleLost(l.id, true)}>Put them at the cursor</Button><Button quiet onClick={() => doc.settleLost(l.id, false)}>Leave them out</Button></>}>{l.by === me.id ? "Someone took that part away while you wrote. " : "It happened at the same moment. "}The words: <q>{l.words}</q></Notice>)}
        <div className="paper" ref={place} />
      </main>
    </div>
  </div>;
}

/** What a screen reader says by itself: problems at once, the rest politely and not more than once in 10 seconds. */
function Said({ save, here, ai }: { save: { text: string; bad: boolean; warn: boolean }; here: string; ai: string }) {
  const [polite, setPolite] = useState(""), last = useRef({ save: save.text, here, ai, at: 0 });
  useEffect(() => {
    const l = last.current, passing = save.text.endsWith("sending") || save.text === "Saving…", wait = Math.max(0, l.at + 10_000 - Date.now());
    const t = setTimeout(() => {
      const news = [ai !== l.ai && (ai || "AI finished. Undo is available beside its text and in the chat"), here !== l.here && here, save.text !== l.save && !save.bad && !passing && save.text].filter(Boolean);
      last.current = { save: passing ? l.save : save.text, here, ai, at: news.length ? Date.now() : l.at };
      if (news.length) setPolite(news.join(". "));
    }, ai !== l.ai ? 0 : wait);
    return () => clearTimeout(t);
  }, [save.text, here, ai]);
  return <><div className="sr" role="status">{polite}</div><div className="sr" role="alert">{save.bad ? save.text : ""}</div></>;
}
