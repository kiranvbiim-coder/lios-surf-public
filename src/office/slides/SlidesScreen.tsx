import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useUnsaved } from "../unsaved";
import { createPortal } from "react-dom";
import { showScreen } from "../../screens/contract";
import { coversPage } from "../../kit/Sheet";
import { printPage } from "../host";
import { printHtml } from "./print";
import { Button, Field, Notice, TextArea } from "../../kit/parts";
import { pickFile, placeFile, readFile, writeFile } from "../host";
import { addSlide, deckBytes, extrasOf, moveSlide, openDeck, removeSlide, setField, slidesOf, type OpenDeck } from "./deck";
import { fileInFolder } from "./host";
import { chatBeside } from "../beside";
import { type Draft, findDraft, fromBase64, keepAside, newDraftName, readDraft, removeDraft, toBase64 } from "../drafts";
import { quiet } from "../../failed";
import type { OfficeScreen } from "../Office";
import * as Y from "yjs";
import type { Slide } from "./model";
import { readDeckFile } from "./pptx";
import { Present } from "./Present";
import { slidesScreen } from "./screen";
import { SlideView } from "./SlideView";
import { useTogether } from "../../share/together";
import "../office.css";
import "./slides.css";

/** One open deck: a number so that each is registered anew, and what opening it had to say. */
interface Shown { nr: number; deck: OpenDeck; title: string; notes: string[]; draft: string }
let count = 0;
const fresh = (): Shown => ({ nr: ++count, deck: openDeck(null, null, null), title: "New presentation", notes: [], draft: newDraftName() });

async function fromFile(inFolder: OfficeScreen["file"]): Promise<Shown | null> {
  const file = inFolder ? await fileInFolder(inFolder) : await pickFile(["pptx"]);
  if (!file) return null;
  const bytes = await readFile(file.id), read = readDeckFile(bytes);
  return { nr: ++count, deck: openDeck(file, bytes, read), title: file.name, notes: read.notes, draft: newDraftName() };
}

/** An unsaved deck as it is kept aside (drafts.ts): its words, and the file it began as. */
interface Kept { slides: Slide[]; original: string | null }

export default function SlidesScreen({ from, draft, file, asked, onStay, onClose }: OfficeScreen) {
  const [now, setNow] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [presenting, setPresenting] = useState<number | null>(null);
  const [, redraw] = useState(0);
  /** What would be lost, said before anything is written; `go` writes. */
  const [ask, setAsk] = useState<{ words: string; yes: string; go: () => void; /** The safe way, offered first. */ copy?: () => void } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const changes = useRef(0);
  const saved = useRef(0);
  const say = useCallback((cause: unknown) => setProblem(cause instanceof Error ? cause.message : String(cause)), []);

  const inTeam = useTogether() !== null; // then every piece of work says who has it
  /** Unsaved work found from before. */
  const [kept, setKept] = useState<Draft<Kept> | null>(null);
  const forget = (name: string) => void removeDraft(name).catch(quiet("a kept copy that stays is offered again and can be thrown away then"));
  useEffect(() => { void findDraft<Kept>("slides", "").then(setKept, quiet("no earlier unsaved work can be looked for")); }, []);

  // While something is not saved it is kept aside, a moment after each change.
  useEffect(() => {
    if (!now) return;
    const { deck } = now;
    const aside = keepAside(() => {
      if (changes.current === saved.current) return null;
      const data: Kept = { slides: slidesOf(deck), original: deck.original ? toBase64(deck.original) : null };
      return { name: now.draft, kind: "slides", title: now.title, data };
    }, () => setProblem("Your unsaved presentation could not be kept aside; save it."));
    deck.doc.on("update", aside.changed);
    if (changes.current !== saved.current) aside.changed();
    return () => { aside.stop(); deck.doc.off("update", aside.changed); };
  }, [now]);

  /** The chat stands beside the slides: then the page is not covered, so it can be typed in and its questions pressed. */
  const [chat, setChat] = useState(false);
  useLayoutEffect(() => (chat ? chatBeside() : coversPage(box.current!)), [chat]);
  useEffect(() => {
    if (from === "new") {
      if (!draft) { setNow(fresh()); return; }
      // Asked for from a list of unsaved work: that one is opened.
      void readDraft<Kept>(draft).then(restore, (cause) => { setNow(fresh()); say(cause); });
      return;
    }
    void fromFile(file).then((next) => { next ? setNow(next) : onClose(); }, say);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, for how this screen was asked for

  useEffect(() => {
    if (!now) return;
    const { deck } = now;
    const heard = () => { changes.current += 1; setDirty(true); redraw((n) => n + 1); };
    deck.doc.on("update", heard);
    const close = showScreen(slidesScreen(`slides:${now.nr}`, now.title, deck, setAt, (start) => setPresenting(start)));
    return () => { deck.doc.off("update", heard); close(); };
  }, [now]);

  const slides = now ? slidesOf(now.deck) : [];
  const found = slides.findIndex((s) => s.id === at), index = found < 0 ? 0 : found, slide = slides[index];
  useEffect(() => { document.querySelector(".slides-list [aria-current]")?.scrollIntoView({ block: "nearest" }); }, [at]);

  const show = (next: Shown | null) => { if (next) { changes.current = saved.current = 0; setDirty(false); setProblem(null); setAt(null); setNow(next); } };
  /** Asks before something unsaved is left behind. */
  const leave = (yes: string, go: () => void) => {
    const left = now?.draft, drop = () => { if (left) forget(left); go(); };
    if (changes.current !== saved.current) setAsk({ words: "What you changed is not saved.", yes, go: drop });
    else drop();
  };
  const restore = (draft: Draft<Kept>) => {
    const original = draft.data.original ? fromBase64(draft.data.original) : null;
    const deck = openDeck(null, original, original ? readDeckFile(original) : null);
    deck.doc.transact(() => { deck.list.delete(0, deck.list.length); deck.list.push(draft.data.slides.map((slide) => new Y.Map<unknown>(Object.entries(slide)))); });
    show({ nr: ++count, deck, title: draft.title, notes: [], draft: draft.name });
    changes.current = 1; setDirty(true); setKept(null);
  };

  // Another screen was asked for (search, a file of the folder): this one is left as by its Close button.
  useEffect(() => { if (asked) leave("Leave it and open the other", onClose); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each request

  const save = async (elsewhere: boolean) => {
    const deck = now?.deck;
    if (!deck) return;
    setBusy(true); setProblem(null);
    try {
      const when = changes.current, { bytes, lost } = await deckBytes(deck);
      const write = async (copied = elsewhere) => {
        setBusy(true);
        try {
          const file = !copied && deck.file ? deck.file : await placeFile(/\.pptx$/i.test(now.title) ? now.title : `${slidesOf(deck)[0]?.title.trim().replace(/[/\\:]/g, " ") || "Presentation"}.pptx`, ["pptx"]);
          if (!file) return;
          await writeFile(file.id, bytes);
          deck.file = file;
          saved.current = when;
          if (changes.current === when && now) forget(now.draft);
          setDirty(changes.current !== when);
          setNow((old) => (old && old.deck === deck ? Object.assign(old, { title: file.name }) : old));
        } catch (cause) { say(cause); }
        finally { setBusy(false); }
      };
      if (!lost.length) await write();
      else if (!elsewhere && deck.file) setAsk({ words: `Your original file will lose: ${lost.join(" ")}`, yes: "Overwrite it", go: () => void write(), copy: () => void write(true) });
      else setAsk({ words: `Not kept in the new file: ${lost.join(" ")}`, yes: "Save anyway", go: () => void write() });
    } catch (cause) { say(cause); }
    finally { setBusy(false); }
  };

  return createPortal(
    <div ref={box} className={chat ? "office beside" : "office"} role="dialog" aria-modal={!chat} aria-label={now?.title ?? "Slides"} tabIndex={-1} data-testid="office-slides">
      <header className="office-head">
        <h2 className="ellipsis">{now?.title ?? "Slides"}</h2>
        <span className="office-state" role="status">{!now ? "" : dirty ? "Not saved" : now.deck.file ? "Saved" : ""}{inTeam && now ? " · Only you" : ""}</span>
        <Button quiet onClick={() => leave("Leave it and start new", () => show(fresh()))}>New</Button>
        <Button quiet onClick={() => leave("Leave it and open", () => void fromFile(undefined).then(show, say))}>Open</Button>
        <Button quiet aria-pressed={chat} onClick={() => setChat(!chat)}>{chat ? "Hide chat" : "Ask the AI"}</Button>
        <span data-pill=""><Button quiet disabled={!now} onClick={() => setPresenting(index)}>Present</Button></span>
        <Button quiet disabled={!now?.deck.history.undoStack.length} onClick={() => now?.deck.history.undo()}>Undo</Button>
        <Button quiet disabled={!now || busy} onClick={() => void save(true)}>Save as</Button>
        <Button quiet disabled={!now} title="Choose Save as PDF in the print window" onClick={() => { if (now) void printPage(now.title, printHtml(now.title, slides, (id) => extrasOf(now.deck, id))).catch(say); }}>PDF</Button>
        <Button ink busy={busy} disabled={!now} onClick={() => void save(false)}>Save</Button>
        <Button quiet onClick={() => leave("Close without saving", onClose)}>Close</Button>
      </header>
      {ask && <Notice kind="warning" actions={<>
        <Button dense autoFocus onClick={() => { setAsk(null); onStay?.(); }}>Cancel</Button>
        <Button dense danger onClick={() => { setAsk(null); ask.go(); }}>{ask.yes}</Button>
        {ask.copy && <Button dense ink onClick={() => { setAsk(null); ask.copy!(); }}>Save a copy</Button>}
      </>}>{ask.words}</Notice>}
      {kept && kept.name !== now?.draft && <Notice actions={<><Button dense onClick={() => { forget(kept.name); setKept(null); }}>Throw it away</Button><Button dense ink onClick={() => leave("Leave this one and open it", () => restore(kept))}>Open it</Button></>}>A presentation you had not saved was kept: {kept.title}.</Notice>}
      {problem && <Notice kind="warning" actions={<Button dense quiet onClick={() => (now ? setProblem(null) : onClose())}>Close</Button>}>{problem}</Notice>}
      {now && now.notes.length > 0 && <p className="k-says">{now.notes.join(" ")}</p>}
      {now && slide && (
        <div className="office-body slides-body">
          <ol className="slides-list" aria-label="Slides">
            {slides.map((s, i) => <li key={s.id}><button type="button" aria-current={i === index || undefined} onClick={() => setAt(s.id)}><span>{i + 1}</span><span className="ellipsis">{s.title || "Untitled"}</span>{extrasOf(now!.deck, s.id).hidden && <small>hidden</small>}</button></li>)}
          </ol>
          <div className="slides-one">
            <SlideView slide={slide} extras={extrasOf(now.deck, slide.id)} />
            <div className="k-actions">
              <Button dense onClick={() => setAt(addSlide(now.deck, index + 1))}>Add slide</Button>
              <Button dense quiet disabled={index === 0} onClick={() => moveSlide(now.deck, slide.id, -1)}>Move up</Button>
              <Button dense quiet disabled={index === slides.length - 1} onClick={() => moveSlide(now.deck, slide.id, 1)}>Move down</Button>
              <Button dense quiet disabled={slides.length < 2} onClick={() => setAsk({ words: `Delete slide ${index + 1}?`, yes: "Delete", go: () => { setAt(slides[index + 1]?.id ?? slides[index - 1]?.id ?? null); removeSlide(now.deck, slide.id); } })}>Delete slide</Button>
            </div>
            <Field label="Title" value={slide.title} onChange={(v) => setField(now.deck, slide.id, "title", v)} />
            {slide.layout === "title"
              ? <TextArea label="Subtitle" rows={2} value={slide.subtitle} onChange={(v) => setField(now.deck, slide.id, "subtitle", v)} />
              : <TextArea label="Lines" says="One line is one point." rows={6} value={slide.bullets.join("\n")} onChange={(v) => setField(now.deck, slide.id, "bullets", v)} />}
            <TextArea label="Speaker notes" rows={3} value={slide.notes} onChange={(v) => setField(now.deck, slide.id, "notes", v)} />
          </div>
        </div>
      )}
      {now && presenting !== null && <Present slides={slides} extras={(id) => extrasOf(now.deck, id)} start={Math.min(presenting, slides.length - 1)} onClose={() => setPresenting(null)} />}
    </div>, document.body);
}
