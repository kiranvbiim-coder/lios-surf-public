// A document over the whole window: the team's one editor (team/ui/doc) for one person and the AI, with Word files.
import { useUnsaved } from "../unsaved";
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { DocEditor } from "../../../team/ui/doc/editor.ts";
import { Tools } from "../../../team/ui/doc/tools.tsx";
import { Team } from "../../../team/ui/parts.tsx";
import "../../../team/ui/doc/doc.css";
import { Button, Notice, State } from "../../kit/parts";
import { coversPage } from "../../kit/Sheet";
import { showScreen } from "../../screens/contract";
import { quiet, tell } from "../../failed";
import "../../teampart/teampart.css";
import type { OfficeScreen } from "../Office";
import { useAsks } from "../asks";
import { chatBeside } from "../beside";
import { shareDocument } from "../../share/shareDocument";
import { ShareSheet } from "../../share/ShareSheet";
import { useTogether } from "../../share/together";
import { type Draft, findDraft, fromBase64, keepAside, newDraftName, readDraft, removeDraft, toBase64 } from "../drafts";
import { takeBack } from "../history";
import { HistoryList } from "../HistoryList";
import { fileInFolder, pickFile, placeFile, printPage, readFile, writeFile } from "../host";
import { readDocx, writeDocx } from "./docx";
import { readMarkdown } from "./markdown";
import { normal, openDoc, type OpenDoc } from "./openDoc";
import { printHtml } from "./print";
import { docScreen } from "./screen";
import "../office.css";
import "./doc.css";

const OPENS = ["docx", "md"], SAVES = ["docx"];
interface Shown { nr: number; doc: OpenDoc; notes: string[]; draft: string }
/** What is kept aside of a document that is not saved: its parts, and the file it came from so that saving keeps that file's formatting. */
interface Kept { blocks: ReturnType<OpenDoc["blocks"]>; original: string | null }
let count = 0;
const OTHER = "Leave it and open the other";

const shown = (doc: OpenDoc, notes: string[] = []): Shown => ({ nr: ++count, doc, notes, draft: newDraftName() });
const fresh = () => shown(openDoc([], "New document"));

async function fromFile(at?: OfficeScreen["file"]): Promise<Shown | null> {
  const file = at ? await fileInFolder(at) : await pickFile(OPENS);
  if (!file) return null;
  const bytes = await readFile(file.id);
  // A Markdown file is only read: saving makes a .docx file, in a place chosen then.
  if (/\.(md|markdown)$/i.test(file.name)) {
    const { blocks, notes } = readMarkdown(new TextDecoder().decode(bytes));
    return shown(openDoc(blocks.map(normal), file.name), notes);
  }
  const { blocks, notes, source } = readDocx(bytes, normal);
  return shown(openDoc(blocks, file.name, file, source), notes);
}

export default function DocScreen({ from, draft, file: atFile, asked, onStay, onClose }: OfficeScreen) {
  const [now, setNow] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState(0);
  /** What would be lost, said before anything is written; `go` writes. */
  const [ask, setAsk] = useState<{ words: string; yes: string; go: () => void; other?: { words: string; go: () => void } } | null>(null);
  const [editor, setEditor] = useState<DocEditor | null>(null);
  const [, again] = useReducer((n: number) => n + 1, 0);
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const changes = useRef(0);
  const saved = useRef(0);
  const say = useCallback((cause: unknown) => setProblem(cause instanceof Error ? cause.message : String(cause)), []);
  /** Unsaved work found from before. */
  const [found, setFound] = useState<Draft<Kept> | null>(null);
  const [side, setSide] = useState(false);
  const forget = (name: string) => void removeDraft(name).catch(quiet("a kept copy that stays is offered again and can be thrown away then"));
  useEffect(() => { void findDraft<Kept>("doc", "").then(setFound, quiet("no earlier unsaved work can be looked for")); }, []);

  // While something is not saved it is kept aside, a moment after each change.
  useEffect(() => {
    if (!now) return;
    const { doc } = now;
    const aside = keepAside(() => {
      if (changes.current === saved.current) return null;
      const data: Kept = { blocks: doc.blocks(), original: doc.word ? toBase64(doc.word.bytes) : null };
      return { name: now.draft, kind: "doc", title: doc.name, data };
    }, tell("Your unsaved document could not be kept aside; save it."));
    doc.host.doc.on("update", aside.changed);
    if (changes.current !== saved.current) aside.changed();
    return () => { aside.stop(); doc.host.doc.off("update", aside.changed); };
  }, [now]);

  /** The chat stands beside the file: then the page is not covered, so it can be typed in and its questions pressed. */
  const [chat, setChat] = useState(false);
  const asks = useAsks();
  /** Present only once the person works with others (share/together.ts). */
  const others = useTogether(), [sharing, setSharing] = useState(false);
  useLayoutEffect(() => (chat ? chatBeside() : coversPage(box.current!)), [chat]);
  useEffect(() => {
    let gone = false;
    if (from === "new") {
      if (!draft) { setNow(fresh()); return; }
      // Asked for from a list of unsaved work: that one is opened.
      void readDraft<Kept>(draft).then((kept) => { if (!gone) restore(kept); }, (cause) => { setNow(fresh()); say(cause); });
      return () => { gone = true; };
    }
    void fromFile(atFile).then((next) => { if (!gone) next ? setNow(next) : onClose(); }, say);
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, for how this screen was asked for

  useEffect(() => {
    if (!now || !place.current || !page.current) return;
    const { doc } = now;
    // The editor keeps its own element so that taking it down never touches one React holds.
    const holder = place.current.appendChild(document.createElement("div"));
    let made: DocEditor | null = null, closeScreen: (() => void) | null = null, timer = 0;
    const heard = () => { changes.current += 1; setDirty(true); };
    try {
      made = new DocEditor(doc, holder, page.current, again);
      setEditor(made);
      const { view } = made.editor;
      doc.finish = () => { if (view.composing) { view.dom.blur(); view.focus(); } };
      closeScreen = showScreen(docScreen(`doc:${now.nr}`, doc));
      doc.host.doc.on("update", heard);
      timer = window.setInterval(() => doc.tick(), 500);
    } catch (cause) { say(cause); }
    return () => {
      window.clearInterval(timer);
      doc.host.doc.off("update", heard);
      closeScreen?.();
      doc.finish = () => {};
      setEditor(null);
      made?.destroy();
      holder.remove();
    };
  }, [now, say]);

  const show = (next: Shown | null) => { if (next) { changes.current = saved.current = 0; setDirty(false); setProblem(null); setAsk(null); setNow(next); } };
  const restore = (draft: Draft<Kept>) => {
    const { blocks, original } = draft.data;
    try {
      const word = original ? readDocx(fromBase64(original), normal).source : null;
      show({ ...shown(openDoc(blocks, draft.title, null, word)), draft: draft.name });
      changes.current = 1; setDirty(true); setFound(null);
    } catch (cause) { say(cause); }
  };
  /** Asks before something unsaved is left behind. */
  const leave = (yes: string, go: () => void) => {
    now?.doc.finish();
    const left = now?.draft, away = () => { if (left) forget(left); go(); };
    if (changes.current !== saved.current) setAsk({ words: "What you changed is not saved.", yes, go: away });
    else away();
  };

  const save = async (elsewhere: boolean) => {
    const doc = now?.doc;
    if (!doc) return;
    setBusy(true); setProblem(null);
    try {
      // A letter still being composed is finished first, so that it is in the file.
      doc.finish();
      const at = changes.current;
      const { bytes, lost } = writeDocx(doc.word, doc.blocks(), normal);
      const write = async (copy: boolean) => {
        setBusy(true);
        try {
          const file = !copy && doc.file ? doc.file : await placeFile(`${doc.name.replace(/\.(docx|md|markdown)$/i, "")}.docx`, SAVES);
          if (!file) return;
          await writeFile(file.id, bytes);
          // From now on the file just written is what the next save keeps unchanged.
          Object.assign(doc, { file, name: file.name, word: readDocx(bytes, normal).source });
          saved.current = at;
          if (changes.current === at) forget(now.draft);
          setDirty(changes.current !== at);
          again();
        } catch (cause) { say(cause); }
        finally { setBusy(false); }
      };
      if (!lost.length) await write(elsewhere);
      // Over the person's own file only when they say so; a copy comes first.
      else if (!elsewhere && doc.file) setAsk({ words: `Your original file will lose: ${lost.join(". ")}.`, yes: "Save a copy", go: () => void write(true), other: { words: "Save over the original", go: () => void write(false) } });
      else setAsk({ words: `Not kept in the file: ${lost.join(". ")}.`, yes: "Save anyway", go: () => void write(elsewhere) });
    } catch (cause) { say(cause); }
    finally { setBusy(false); }
  };

  const pdf = () => {
    if (!now) return;
    now.doc.finish(); setProblem(null);
    void printPage(now.doc.name, printHtml(now.doc.name, now.doc.blocks())).catch(say);
  };

  const keys = (event: KeyboardEvent) => {
    // Escape leaves the text for the tools, and does not reach the chat behind.
    if (event.key === "Escape" && !event.nativeEvent.isComposing && (event.target as HTMLElement).classList.contains("ProseMirror")) {
      event.preventDefault(); event.stopPropagation(); box.current?.querySelector<HTMLElement>(".tb [tabindex='0']")?.focus();
    }
  };
  const title = now?.doc.name ?? "Document";

  // A different question took the place of that one: the request is off.
  useEffect(() => { if (asked && ask && ask.yes !== OTHER) onStay?.(); }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the question changes
  // Another screen was asked for (search, a file of the folder): this one is left as by its Close button.
  useEffect(() => { if (asked) void leave(OTHER, onClose); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each request

  /** The team's place lies under this screen: going there closes it, as Close does, so unsaved work is asked about first. */
  const toTeam = (go: () => void) => leave("Leave it and go to your team", () => { onClose(); go(); });

  return createPortal(
    <div ref={box} className={chat ? "office officedoc beside" : "office officedoc"} role="dialog" aria-modal={!chat} aria-label={title} tabIndex={-1} data-testid="office-doc" onKeyDown={keys}>
      <header className="office-head">
        <h2 className="ellipsis">{title}</h2>
        <span className="office-state" role="status">{!now ? "" : dirty ? "Not saved" : now.doc.file ? "Saved" : ""}{others && now ? " · Only you" : ""}</span>
        {others && <Button quiet disabled={!now} onClick={() => { now?.doc.finish(); setSharing(true); }}>Share</Button>}
        <Button quiet onClick={() => leave("Leave it and start new", () => show(fresh()))}>New</Button>
        <Button quiet onClick={() => leave("Leave it and open", () => void fromFile().then(show, say))}>Open</Button>
        <Button quiet={chat || !asks} ink={!chat && asks} aria-pressed={chat} onClick={() => setChat(!chat)}>{chat ? "Hide chat" : asks ? "The AI asks you something" : "Ask the AI"}</Button>
        <Button quiet disabled={!now} aria-pressed={side} onClick={() => setSide(!side)}>History</Button>
        <Button quiet disabled={!now} onClick={pdf}>Print or save as PDF</Button>
        <Button quiet disabled={!now || busy} onClick={() => void save(true)}>Save as</Button>
        <Button main disabled={!now} busy={busy} onClick={() => void save(false)}>Save</Button>
        <Button quiet onClick={() => leave("Close without saving", onClose)}>Close</Button>
      </header>
      {sharing && others && now && <ShareSheet to={{ ...others, show: (id) => toTeam(() => others.show(id)), ...(others.invite ? { invite: () => toTeam(others.invite!) } : {}) }} name={now.doc.name.replace(/\.(docx|md|markdown)$/i, "")} leftOut={now.notes} share={(title, people) => shareDocument(others, title, people, now.doc.host.doc)} onClose={() => setSharing(false)} />}
      {ask && <Notice kind="warning" actions={<><Button dense onClick={() => { setAsk(null); onStay?.(); }}>Cancel</Button>{ask.other && <Button dense onClick={() => { setAsk(null); ask.other!.go(); }}>{ask.other.words}</Button>}<Button dense ink onClick={() => { setAsk(null); ask.go(); }}>{ask.yes}</Button></>}>{ask.words}</Notice>}
      {found && found.name !== now?.draft && <Notice actions={<><Button dense onClick={() => { forget(found.name); setFound(null); }}>Throw it away</Button><Button dense ink onClick={() => leave("Leave this one and open it", () => restore(found))}>Open it</Button></>}>A document you had not saved was kept: {found.title}.</Notice>}
      {problem && <Notice kind="error" actions={<Button dense onClick={() => (now ? setProblem(null) : onClose())}>Close</Button>}>{problem}</Notice>}
      {now && now.notes.length > 0 && read !== now.nr && <Notice actions={<Button dense onClick={() => setRead(now.nr)}>Close</Button>}>{now.doc.word ? "Also in this file, not shown here; unchanged parts keep it when you save: " : "Left out of this file: "}{now.notes.join(", ")}.</Notice>}
      {editor?.lost.map((l) => <Notice key={l.id} kind="warning" actions={<><Button dense onClick={() => editor.settleLost(l.id, true)}>Put them at the cursor</Button><Button dense quiet onClick={() => editor.settleLost(l.id, false)}>Leave them out</Button></>}>These words lost their place, because their paragraph was taken away: <q>{l.words}</q></Notice>)}
      <div className="office-row">
      <div className="office-body">
        {!now && !problem && <State kind="loading" title="Opening…" />}
        <div className="teampart officedoc-wrap">
          <Team>
            <div className="docs alone">
              <div className="sheetside">
                {editor && <Tools editor={editor.editor} readOnly={editor.readOnly} can={now!.doc.host.can} undo={() => editor.undo()} redo={() => editor.redo()} />}
                <main className="page" ref={page} tabIndex={-1}><div className="paper" ref={place} /></main>
              </div>
            </div>
          </Team>
        </div>
      </div>
        {side && now && <HistoryList changes={now.doc.history} onBack={(change) => void takeBack(change).then((why) => { if (why) setProblem(why); again(); }, say)} />}
      </div>
    </div>, document.body);
}
