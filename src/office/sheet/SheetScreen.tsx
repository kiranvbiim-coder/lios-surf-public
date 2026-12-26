import { SourceList } from "./SourceList";
import { useUnsaved } from "../unsaved";
import { SOURCES } from "./sources";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createUniver, LocaleType } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";
import { newLook } from "../../newlook/look";
import { showScreen } from "../../screens/contract";
import type { Finished } from "../../finance/finished";
import { HONEST, sentences } from "../../finance/verdict";
import { useAsks } from "../asks";
import { chatBeside } from "../beside";
import { quiet, tell } from "../../failed";
import { coversPage } from "../../kit/Sheet";
import { Button, Notice, State } from "../../kit/parts";
import { fileInFolder, pickFile, placeFile, printPage, readFile, writeFile } from "../host";
import { type Draft, findDraft, fromBase64, keepAside, newDraftName, readDraft, removeDraft, toBase64 } from "../drafts";
import { followSheet } from "../link/store";
import { bindSheet } from "./binding";
import type { OfficeScreen } from "../Office";
import { a1Of, parseA1 } from "./liveSheet";
import { sheetPageHtml } from "./printPage";
import { blankSheet, type SpreadsheetContent } from "./model";
import { checkOf, contentOf, openSheet, shapeChanged, type OpenSheet } from "./openSheet";
import { sheetScreen } from "./screen";
import { toUniverWorkbookProjection } from "./univerArtifact";
import { readSheetFile } from "./xlsxRead";
import { writeSheetFile } from "./xlsxWrite";
import { HistoryList } from "../HistoryList";
import { takeBack } from "../history";
import { useTogether } from "../../share/together";
import "../office.css";

const OPENS = ["xlsx", "csv"], SAVES = ["xlsx"];
/** One open sheet: a number so that the grid is built anew for each, and what the file holds that the grid does not show. */
interface Shown { nr: number; sheet: OpenSheet; title: string; notes: string[]; draft: string }
/** What is kept aside of a sheet that is not saved: enough to save it later with the file's own formatting. */
interface Kept { content: SpreadsheetContent; base: SpreadsheetContent | null; original: string | null; notKept: boolean }
let count = 0;
const OTHER = "Leave it and open the other";

const shown = (sheet: OpenSheet, title: string, notes: string[] = []): Shown => ({ nr: ++count, sheet, title, notes, draft: newDraftName() });
const fresh = () => shown(openSheet(blankSheet(), null, null), "New sheet");

async function fromFile(at?: OfficeScreen["file"]): Promise<Shown | null> {
  const file = at ? await fileInFolder(at) : await pickFile(OPENS);
  if (!file) return null;
  const bytes = await readFile(file.id), { content, notes } = readSheetFile(file.name, bytes);
  // A CSV is only read: saving makes an .xlsx file, in a place chosen then.
  const csv = /\.csv$/i.test(file.name);
  return shown(openSheet(content, csv ? null : file, csv ? null : bytes), file.name, notes);
}

export default function SheetScreen({ from, draft, file: atFile, asked, onStay, onClose }: OfficeScreen) {
  const [now, setNow] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState(0);
  /** What would be lost, said before anything is written; `go` writes. */
  const [ask, setAsk] = useState<{ words: string; yes: string; go: () => void; other?: { words: string; go: () => void } } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  /** Every sheet as the grid shows it, set while a grid stands. */
  const shownCells = useRef<() => { name: string; rows: string[][] }[]>(() => []);
  const changes = useRef(0);
  const saved = useRef(0);
  const say = useCallback((cause: unknown) => setProblem(cause instanceof Error ? cause.message : String(cause)), []);
  const inTeam = useTogether() !== null; // then every piece of work says who has it
  /** Unsaved work found from before. */
  const [found, setFound] = useState<Draft<Kept> | null>(null);
  const [side, setSide] = useState<false | "history" | "sources">(false);
  const [tick, setTick] = useState(0);
  /** The program's word on a valuation workbook, looked at again after each change: the grid works formulas out a moment later. */
  const [check, setCheck] = useState<{ nr: number; said: Finished | null } | null>(null);
  const forget = (name: string) => void removeDraft(name).catch(quiet("a kept copy that stays is offered again and can be thrown away then"));
  useEffect(() => { void findDraft<Kept>("sheet", "").then(setFound, quiet("no earlier unsaved work can be looked for")); }, []);

  // While something is not saved it is kept aside, a moment after each change.
  useEffect(() => {
    if (!now) return;
    const { sheet } = now;
    const aside = keepAside(() => {
      if (changes.current === saved.current) return null;
      const data: Kept = { content: contentOf(sheet), base: sheet.base, original: sheet.original ? toBase64(sheet.original) : null, notKept: sheet.notKept };
      return { name: now.draft, kind: "sheet", title: now.title, data };
    }, tell("Your unsaved sheet could not be kept aside; save it."));
    sheet.doc.on("update", aside.changed);
    if (changes.current !== saved.current) aside.changed();
    return () => { aside.stop(); sheet.doc.off("update", aside.changed); };
  }, [now]);


  /** The chat stands beside the file: then the page is not covered, so it can be typed in and its questions pressed. */
  const [chat, setChat] = useState(false);
  const asks = useAsks();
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
    if (!now || !grid.current) return;
    const { sheet } = now;
    // Univer keeps its own element so that taking it down never touches one React holds.
    const holder = grid.current.appendChild(document.createElement("div"));
    holder.className = "office-grid";
    const { univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US, darkMode: !newLook(), locales: { [LocaleType.EN_US]: enUS },
      presets: [UniverSheetsCorePreset({ container: holder, header: true, toolbar: true, ribbonType: "simple" })],
    });
    // The library's two hidden typing boxes are Tab stops without a name: named from here as they appear.
    const nameBoxes = () => {
      for (const [id, name] of [["__editor___INTERNAL_EDITOR__DOCS_NORMAL", "Cell text"], ["__editor___INTERNAL_EDITOR__DOCS_FORMULA_BAR", "Formula bar"]]) {
        const box = document.getElementById(id);
        if (box && !box.hasAttribute("aria-label")) { box.setAttribute("aria-label", name); box.setAttribute("role", "textbox"); }
      }
    };
    const named = new MutationObserver(nameBoxes);
    named.observe(document.body, { childList: true, subtree: true });
    let binding: { dispose: () => void } | null = null, closeScreen: (() => void) | null = null, marks: { dispose: () => void }[] = [], timer = 0;
    let unfollow: (() => void) | null = null;
    const heard = () => { changes.current += 1; setDirty(true); setTick(changes.current); };
    try {
      const book = univerAPI.createWorkbook(toUniverWorkbookProjection(contentOf(sheet)));
      binding = bindSheet({
        book, univer: univerAPI, doc: sheet.doc, onError: setProblem, onNotKept: () => { sheet.notKept = true; },
        onOutside: (changed) => {
          for (const mark of marks) mark.dispose();
          const front = book.getActiveSheet();
          marks = changed.filter((c) => c.sheetId === front.getSheetId()).slice(0, 50).flatMap((c) => { try { return [front.getRange(c.ref).highlight()]; } catch (cause) { quiet("a changed cell outside the grid is not marked")(cause); return []; } });
          window.clearTimeout(timer);
          timer = window.setTimeout(() => { for (const mark of marks) mark.dispose(); marks = []; }, 4000);
        },
      });
      sheet.typing = () => {
        const cell = book.isCellEditing() ? book.getActiveCell() : null;
        return cell ? { sheetId: cell.getSheetId(), ref: a1Of(cell.getRow(), cell.getColumn()) } : null;
      };
      sheet.finish = async () => { if (book.isCellEditing()) await book.endEditingAsync(true); };
      sheet.shows = (tab, ref) => book.getSheetByName(tab)?.getRange(ref).getDisplayValue() ?? "";
      shownCells.current = () => {
        const filled = new Map(contentOf(sheet).sheets.map((s) => [s.id, Object.keys(s.cells).map((ref) => parseA1(ref)!)]));
        return book.getSheets().map((s) => {
          const at = filled.get(s.getSheetId()) ?? [], rows = at.reduce((n, c) => Math.max(n, c.row + 1), 0), cols = at.reduce((n, c) => Math.max(n, c.col + 1), 0);
          return { name: s.getSheetName(), rows: rows ? s.getRange(0, 0, rows, cols).getDisplayValues() : [] };
        });
      };
      closeScreen = showScreen(sheetScreen(`sheet:${now.nr}`, now.title, sheet));
      sheet.doc.on("update", heard);
      // Its numbers are remembered for the documents and slides that use them (../link).
      unfollow = followSheet(() => sheet.file, sheet.doc,
        () => contentOf(sheet).sheets.flatMap((s) => Object.keys(s.cells).map((ref) => ({ sheet: s.name, ref }))),
        (name, ref) => book.getSheetByName(name)?.getRange(ref).getDisplayValue());
    } catch (cause) { say(cause); }
    return () => {
      named.disconnect();
      sheet.doc.off("update", heard);
      // While the grid still stands: it is asked for what the cells show.
      unfollow?.();
      window.clearTimeout(timer);
      closeScreen?.();
      binding?.dispose();
      sheet.typing = () => null;
      sheet.finish = async () => {};
      sheet.shows = undefined;
      univer.dispose();
      holder.remove();
    };
  }, [now, say]);

  const restore = (draft: Draft<Kept>) => {
    const { content, base, original, notKept } = draft.data;
    const sheet = openSheet(content, null, original ? fromBase64(original) : null);
    Object.assign(sheet, { base, notKept });
    show({ ...shown(sheet, draft.title), draft: draft.name });
    changes.current = 1; setDirty(true); setFound(null);
  };
  const show = (next: Shown | null) => { if (next) { changes.current = saved.current = 0; setDirty(false); setProblem(null); setNow(next); } };
  /** Asks before something unsaved is left behind. */
  const leave = async (yes: string, go: () => void) => {
    // A cell still being typed in counts as a change.
    await now?.sheet.finish();
    const left = now?.draft;
    if (changes.current !== saved.current) setAsk({ words: "What you changed is not saved.", yes, go: () => { if (left) forget(left); go(); } });
    else { if (left) forget(left); go(); }
  };

  const save = async (elsewhere: boolean) => {
    const sheet = now?.sheet;
    if (!sheet) return;
    setBusy(true); setProblem(null);
    try {
      // A cell still being typed in is finished first, so that it is in the file.
      await sheet.finish();
      const at = changes.current, content = contentOf(sheet);
      const { bytes, lost } = writeSheetFile(sheet.original, sheet.base, content);
      if (sheet.notKept) lost.push("Changes to widths, borders, merged cells or frozen rows");
      if (sheet.original && shapeChanged(sheet)) lost.push("The file's own formatting does not move with inserted or deleted rows and columns");
      const write = async (copy: boolean) => {
        setBusy(true);
        try {
          const file = !copy && sheet.file ? sheet.file : await placeFile(/\.(xlsx|csv)$/i.test(now.title) ? now.title.replace(/\.csv$/i, ".xlsx") : `${now.title}.xlsx`, SAVES);
          if (!file) return;
          await writeFile(file.id, bytes);
          Object.assign(sheet, { file, original: bytes, base: content, notKept: false });
          saved.current = at;
          if (changes.current === at) forget(now.draft);
          setDirty(changes.current !== at);
          setNow((old) => (old && old.sheet === sheet ? Object.assign(old, { title: file.name }) : old));
        } catch (cause) { say(cause); }
        finally { setBusy(false); }
      };
      if (!lost.length) await write(elsewhere);
      // Over the person's own file only when they say so; a copy comes first.
      else if (!elsewhere && sheet.file) setAsk({ words: `Your original file will lose: ${lost.join(". ")}.`, yes: "Save a copy", go: () => void write(true), other: { words: "Save over the original", go: () => void write(false) } });
      else setAsk({ words: `Not kept in the file: ${lost.join(". ")}.`, yes: "Save anyway", go: () => void write(elsewhere) });
    } catch (cause) { say(cause); }
    finally { setBusy(false); }
  };

  const print = async () => {
    if (!now) return;
    try {
      await now.sheet.finish();
      await printPage(now.title, sheetPageHtml(now.title, shownCells.current()));
    } catch (cause) { say(cause); }
  };

  // A different question took the place of that one: the request is off.
  useEffect(() => { if (asked && ask && ask.yes !== OTHER) onStay?.(); }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the question changes
  // Another screen was asked for (search, a file of the folder): this one is left as by its Close button.
  useEffect(() => { if (asked) void leave(OTHER, onClose); }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each request

  useEffect(() => {
    if (!now) return;
    const look = () => setCheck({ nr: now.nr, said: checkOf(now.sheet) });
    // Twice: a large workbook is still being worked out at the first look.
    const soon = window.setTimeout(look, 700), later = window.setTimeout(look, 3000);
    return () => { window.clearTimeout(soon); window.clearTimeout(later); };
  }, [now, tick]);
  const word = check && now && check.nr === now.nr ? check.said : null;
  return createPortal(
    <div ref={box} className={chat ? "office beside" : "office"} role="dialog" aria-modal={!chat} aria-label={now?.title ?? "Sheet"} tabIndex={-1} data-testid="office-sheet">
      <header className="office-head">
        <h2 className="ellipsis">{now?.title ?? "Sheet"}</h2>
        <span className="office-state" role="status">{!now ? "" : dirty ? "Not saved" : now.sheet.file ? "Saved" : ""}{inTeam && now ? " · Only you" : ""}</span>
        <Button quiet onClick={() => leave("Leave it and start new", () => show(fresh()))}>New</Button>
        <Button quiet onClick={() => leave("Leave it and open", () => void fromFile().then(show, say))}>Open</Button>
        <Button quiet={chat || !asks} ink={!chat && asks} aria-pressed={chat} onClick={() => setChat(!chat)}>{chat ? "Hide chat" : asks ? "The AI asks you something" : "Ask the AI"}</Button>
        <Button quiet disabled={!now} aria-pressed={side === "history"} onClick={() => setSide(side === "history" ? false : "history")}>History</Button>
        {now && contentOf(now.sheet).sheets.some((s) => s.name === SOURCES) && <Button quiet aria-pressed={side === "sources"} onClick={() => setSide(side === "sources" ? false : "sources")}>Sources</Button>}
        <Button quiet disabled={!now || busy} onClick={() => void save(true)}>Save as</Button>
        <Button quiet disabled={!now} title="The cells as a PDF; charts, pictures and colours are not in it" onClick={() => void print()}>Save as PDF</Button>
        <Button main disabled={!now} busy={busy} onClick={() => void save(false)}>Save</Button>
        <Button quiet onClick={() => leave("Close without saving", onClose)}>Close</Button>
      </header>
      {ask && <Notice kind="warning" actions={<><Button dense onClick={() => { setAsk(null); onStay?.(); }}>Cancel</Button>{ask.other && <Button dense onClick={() => { setAsk(null); ask.other!.go(); }}>{ask.other.words}</Button>}<Button dense ink onClick={() => { setAsk(null); ask.go(); }}>{ask.yes}</Button></>}>{ask.words}</Notice>}
      {found && found.name !== now?.draft && <Notice actions={<><Button dense onClick={() => { forget(found.name); setFound(null); }}>Throw it away</Button><Button dense ink onClick={() => leave("Leave this one and open it", () => restore(found))}>Open it</Button></>}>A sheet you had not saved was kept: {found.title}.</Notice>}
      {problem && <Notice kind="error" actions={<Button dense onClick={() => (now ? setProblem(null) : onClose())}>Close</Button>}>{problem}</Notice>}
      {now && now.notes.length > 0 && read !== now.nr && <Notice actions={<Button dense onClick={() => setRead(now.nr)}>Close</Button>}>Also in this file, kept when you save but not shown here: {now.notes.join(", ")}.</Notice>}
      {word && <Notice kind={word.missing.length ? "warning" : "quiet"} data-testid="valuation-check">
        <b>{word.missing.length ? "This valuation is not finished" : "Nothing is missing"}</b> (checked by the program, not by the AI). {word.missing.length ? sentences(word.missing) : HONEST}
        {word.own.length > 0 && ` Typed with no source beside it: ${word.own.join(", ")}.`}
      </Notice>}
      <div className="office-row">
        <div ref={grid} className="office-body">{!now && !problem && <State kind="loading" title="Opening…" />}</div>
        {side === "sources" && now && <SourceList content={contentOf(now.sheet)} />}
        {side === "history" && now && <HistoryList changes={now.sheet.history} onBack={(change) => void takeBack(change).then((why) => { if (why) setProblem(why); setTick((n) => n + 1); }, say)} />}
      </div>
    </div>, document.body);
}
