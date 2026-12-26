import { unmarked } from "./marks";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { engineCommand, settingDefs, settingOverrides } from "./ipc";
import { brand } from "./brand";
import { Markdown } from "./Markdown";
import { engineKey, guides, pathTo, treeRoots } from "./sessionTree";
import { forkSiblings, hasRewindPoint, indexBranches, isTranscriptEntry, open, RewindSelector, sessionLeafCounts, siblingBranchPaths, TreeSelector, type RewindMessage, type RewindTurn, type TreeDrawn, type TreeEntry, type TreeKey, type TreePart, type TreeRow } from "./vendor/omp-session-tree/pickers";
import "./sessionTree.css";

export type HistoryPicker = { kind: "tree" | "rewind"; startAt?: string };
/** Moves the chat to `entryId`. Resolves to what went wrong, in words, or null when the chat has moved (or was left as it was). */
export type MoveTo = (entryId: string, how: { summarize: boolean; instructions?: string }) => Promise<string | null>;
interface Entries { entries: TreeEntry[]; leafId: string | null }

/** The setting as the person has it, else as the engine ships it. */
export async function setting<T>(key: string): Promise<T | undefined> {
  const [mine, defs] = await Promise.all([settingOverrides(), settingDefs()]);
  return (mine[key] ?? defs[key]?.default) as T | undefined;
}

/** The engine's `/tree` and `/rewind` pickers over this chat. Both end in the same move (pin `modes/controllers/selector-controller.ts` 1650-1870): the way left
 *  stays in the chat as a branch, and with branch summaries switched on the person is asked about one first. */
export function HistorySheet({ picker, sessionName, onMove, onClose }: { picker: HistoryPicker; sessionName?: string | null; onMove: MoveTo; onClose: () => void }) {
  const [data, setData] = useState<(Entries & { filter?: string; asks: boolean }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.all([engineCommand("get_entries") as Promise<Entries>, setting<string>("treeFilterMode"), setting<boolean>("branchSummary.enabled")])
      .then(([d, filter, asks]) => { if (live) setData({ ...d, filter, asks: asks === true }); }, (e) => { if (live) setProblem(String(e).replace(/^Error:\s*/, "")); });
    return () => { live = false; };
  }, []);
  const move = (entryId: string, how: { summarize: boolean; instructions?: string }) => {
    setMoving(true); setProblem(null); setLeaving(null);
    void onMove(entryId, how).then((wrong) => { setMoving(false); setProblem(wrong); });
  };
  const pick = (entryId: string, summarize: boolean) => { if (moving) return; if (!summarize && data?.asks) setLeaving(entryId); else move(entryId, { summarize }); };
  const title = picker.kind === "tree" ? "Session tree" : "Rewind";
  let body: ReactNode = null;
  if (data && leaving !== null) body = <SummaryQuestion onAnswer={(how) => (how ? move(leaving, how) : setLeaving(null))} />;
  else if (data && picker.kind === "tree") body = data.entries.length === 0 ? <Nothing text="No entries in session" onClose={onClose} /> : <Tree data={data} filter={data.filter} sessionName={sessionName} onPick={pick} onClose={onClose} onProblem={setProblem} />;
  else if (data) body = hasRewindPoint(data.entries) ? <Rewind data={data} startAt={picker.startAt} onPick={(id) => pick(id, false)} onClose={onClose} /> : <Nothing text="No messages to branch from" onClose={onClose} />;
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal wide picker" role="dialog" aria-modal="true" aria-label={title} aria-busy={moving || !data || undefined} data-testid={`${picker.kind}-picker`}>
        <div className="picker-head"><strong>{title}</strong>{picker.kind === "tree" ? sessionName && <span className="muted">{sessionName}</span> : <span className="muted">pick the point to continue from</span>}</div>
        {problem && <p className="notice" role="alert">{problem}</p>}
        {body ?? (problem ? <Nothing text="" onClose={onClose} /> : <p className="picker-empty muted">Reading the chat…</p>)}
      </div>
    </div>
  );
}

function Nothing({ text, onClose }: { text: string; onClose: () => void }) {
  usePickerKeys((key) => { if (key.id !== "escape") return false; onClose(); return true; });
  return <><p className="picker-empty muted">{text}</p><Bar actions={[{ id: "close", label: "Close", keys: ["esc"], end: true }]} onAction={onClose} /></>;
}

/** Keys go to the picker while it is up, before anything else in the window reads them; a button that has the keyboard keeps Enter, Space and Tab. */
function usePickerKeys(onKey: (key: TreeKey) => boolean) {
  const latest = useRef(onKey);
  latest.current = onKey;
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const own = (e.target as Element | null)?.closest?.(".picker button, .picker textarea");
      if (own && (e.key === "Enter" || e.key === " " || own.tagName === "TEXTAREA") && e.key !== "Escape") return;
      if (e.metaKey) return; // Copy, paste and the window's own shortcuts.
      const key = engineKey(e);
      if (key && latest.current(key)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, []);
}

const KEYCAP: Record<string, string> = { enter: "⏎", shift: "⇧", ctrl: "⌃", alt: "⌥", esc: "esc", escape: "esc", up: "↑", down: "↓", left: "←", right: "→", pageUp: "PgUp", pageDown: "PgDn", backspace: "⌫" };
const Keys = ({ keys }: { keys: readonly string[] }) => <>{keys.map((k) => <kbd key={k}>{KEYCAP[k] ?? (k.length === 1 ? k.toUpperCase() : k)}</kbd>)}</>;
const Hint = ({ keys, children }: { keys: readonly string[]; children: string }) => <span className="picker-hint"><Keys keys={keys} />{children}</span>;

type Action = { id: string; label: string; keys?: readonly string[]; primary?: boolean; end?: boolean };
function Bar({ actions, onAction, children }: { actions: readonly Action[]; onAction: (id: string) => void; children?: ReactNode }) {
  return (
    <div className="picker-bar">
      <div className="picker-hints">{children}</div>
      {[...actions].sort((a, b) => Number(!!a.primary) - Number(!!b.primary)).map((a) => <button key={a.id} type="button" className={a.primary ? "btn confirm" : "btn"} onMouseDown={(e) => e.preventDefault()} onClick={() => onAction(a.id)}>{a.label}{a.keys && <span className="picker-keys" aria-hidden="true"><Keys keys={a.keys} /></span>}</button>)}
    </div>
  );
}

/** A field the picker edits: keys reach it through the picker, and what is pasted or composed is typed into it at once. */
function Field({ label, line, placeholder, onReplace, field }: { label: string; line: { text: string; cursor: number }; placeholder?: string; onReplace: (text: string) => void; field?: RefObject<HTMLInputElement | null> }) {
  const mine = useRef<HTMLInputElement>(null);
  const ref = field ?? mine;
  useEffect(() => { ref.current?.focus(); }, [ref]);
  useLayoutEffect(() => { if (document.activeElement === ref.current) ref.current?.setSelectionRange(line.cursor, line.cursor); }, [ref, line.text, line.cursor]);
  return <input ref={ref} className="picker-field" aria-label={label} placeholder={placeholder} value={line.text} onChange={(e) => onReplace(e.target.value)} spellCheck={false} autoComplete="off" />;
}

const ROW = 30;
/** Rows drawn beyond the part in view, so a quick scroll meets no gap. */
const SPARE = 12;
/** Levels a deep tree shows before its older ones are left off. */
const MOST_LEVELS = 10;

function Tree({ data, filter, sessionName, onPick, onClose, onProblem }: { data: Entries; filter?: string; sessionName?: string | null; onPick: (id: string, summarize: boolean) => void; onClose: () => void; onProblem: (m: string) => void }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const calls = useRef({ onPick, onClose });
  calls.current = { onPick, onClose };
  const list = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ top: 0, height: 420 });
  const picker = useMemo(() => open(() => TreeSelector({
    roots: treeRoots(data.entries), currentLeafId: data.leafId, terminalHeight: 28, initialFilterMode: filter, sessionName: sessionName ?? undefined,
    onSelect: (id, { summarize }) => calls.current.onPick(id, summarize), onCancel: () => calls.current.onClose(),
    onLabelChange: (entryId, label) => void engineCommand("set_label", { entryId, label: label ?? null }).catch((e) => onProblem(String(e))),
  })).props.children.props, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = (work: () => void) => { work(); redraw(); };
  usePickerKeys((key) => { const taken = picker.onKey(key); redraw(); return taken; });
  const term = picker.term();
  const selected = picker.selected();
  const at = term.entries.findIndex((r) => r.id === selected);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => setSize({ top: el.scrollTop, height: el.clientHeight });
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || at < 0) return;
    if (at * ROW < el.scrollTop) el.scrollTop = at * ROW;
    else if ((at + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (at + 1) * ROW - el.clientHeight;
  }, [at, term.entries.length, size.height]);
  const from = Math.max(0, Math.floor(size.top / ROW) - SPARE);
  const rows = term.entries.slice(from, Math.ceil((size.top + size.height) / ROW) + SPARE);
  const hidden = Math.max(0, rows.reduce((most, r) => (r.graph ? most : Math.max(most, r.depth)), 0) - MOST_LEVELS);
  const replace = (text: string) => act(() => { picker.onAction("clear", {}); if (text) picker.onKey({ id: "text", text, kind: "press" }); });
  const relabel = (text: string) => act(() => { picker.onKey({ id: "end" }); picker.onKey({ id: "ctrl+u" }); if (text) picker.onKey({ id: "text", text }); });
  return (
    <>
      <div className="picker-top">
        <Field key={term.label ? "resting" : "search"} label="Search entries" placeholder={picker.placeholder} line={term.field} onReplace={replace} />
        <div className="picker-tabs" role="tablist" aria-label="Filter">{picker.tabs.map((t) => <button key={t.id} type="button" role="tab" tabIndex={-1} aria-selected={picker.tab() === t.id} onMouseDown={(e) => e.preventDefault()} onClick={() => act(() => picker.onAction("tab", { value: t.id }))}>{t.label}</button>)}</div>
      </div>
      <div className="picker-body">
        <div ref={list} className="picker-list" role="listbox" aria-label="Entries" aria-activedescendant={selected ? `entry-${selected}` : undefined} tabIndex={-1} onScroll={(e) => setSize({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
          {term.entries.length === 0
            ? <p className="picker-empty muted">{picker.empty().map((p, i) => (p.s === "key" ? <kbd key={i}>{p.t.split("+").map((k) => KEYCAP[k] ?? k.toUpperCase()).join("")}</kbd> : <span key={i}>{brand(p.t)}</span>))}</p>
            : <div style={{ height: term.entries.length * ROW, position: "relative" }}>{rows.map((r, i) => (
              <div key={r.id} id={`entry-${r.id}`} className="picker-row" role="option" aria-selected={r.id === selected} aria-current={r.id === data.leafId || undefined} data-active={r.active || undefined} style={{ top: (from + i) * ROW }}
                onMouseDown={(e) => { e.preventDefault(); act(() => picker.onSelect(r.id)); }} onDoubleClick={() => act(() => picker.onActivate(r.id))}>
                <Before row={r} hidden={hidden} />
                {r.active && !r.graph && <span className="picker-dot" aria-label="on this chat's path" />}
                {r.label && <span className="s-warning">[{brand(r.label)}]</span>}
                <span className="picker-text">{r.parts.map((p, k) => <Part key={k} part={p} />)}</span>
                {r.id === data.leafId && <span className="picker-here">current</span>}
              </div>))}</div>}
        </div>
        <div className="picker-side" data-testid="tree-preview">
          {term.label
            ? <><h4>Label</h4><p className="muted">Empty to remove</p><Field label="Label" line={term.label} onReplace={relabel} /></>
            : picker.children.flatMap((draw) => draw() ?? []).map((d, i) => <Drawn key={i} d={d} />)}
        </div>
      </div>
      <Bar actions={picker.actions()} onAction={(id) => act(() => picker.onAction(id, {}))}>
        {!term.label && <>
          <Hint keys={["up", "down"]}>step</Hint><Hint keys={["alt", "up", "down"]}>turn</Hint>
          <span className="muted" aria-live="polite">{term.entries.length === term.total || picker.tab() === "branches" ? `${term.entries.length}` : `${term.entries.length}/${term.total}`}</span>
        </>}
      </Bar>
    </>
  );
}

const Part = ({ part }: { part: TreePart }) => <span className={`${part.s ? `s-${part.s}` : ""}${part.strong ? " strong" : ""}`}>{brand(part.t)}</span>;

/** The lines before a row: in the entry list its place under the forks above it, in the branch list its lanes of the graph (a split drawn hollow). */
function Before({ row, hidden }: { row: TreeRow; hidden: number }) {
  if (!row.graph) return <span className="picker-guides" aria-hidden="true">{guides(row, hidden).map((g, i) => <i key={i} data-g={g}>{g === "more" ? "…" : ""}</i>)}</span>;
  const { cells, split } = row.graph;
  const node = cells.indexOf("node");
  const opens = Math.max(cells.lastIndexOf("tee"), cells.lastIndexOf("corner"));
  return <span className="picker-guides" aria-hidden="true">{cells.map((c, i) => <i key={i} data-g={c} data-split={c === "node" && split ? "" : undefined} data-on={row.active || undefined} data-out={i >= node && i < opens ? "" : undefined} />)}</span>;
}

/** What the picker shows of the entry under the cursor. */
function Drawn({ d }: { d: TreeDrawn }) {
  const p = d.props as { text?: string; role?: string; spans?: TreePart[] };
  if (d.type === "md") return <div className="picker-md"><Markdown text={brand(p.text ?? "")} onLink={() => {}} /></div>;
  if (d.type === "code") return <pre>{brand(p.text ?? "")}</pre>;
  if (p.role === "omp.picker.title") return <h4>{brand(p.text ?? "")}</h4>;
  return <p>{p.spans?.map((s, i) => <Part key={i} part={s} />) ?? brand(p.text ?? "")}</p>;
}

function Rewind({ data, startAt, onPick, onClose }: { data: Entries; startAt?: string; onPick: (id: string) => void; onClose: () => void }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const calls = useRef({ onPick, onClose });
  calls.current = { onPick, onClose };
  const page = useRef<HTMLDivElement>(null);
  const picker = useMemo(() => {
    const roots = treeRoots(data.entries);
    const index = indexBranches(roots);
    const leaves = sessionLeafCounts(roots, data.leafId);
    return open(() => RewindSelector({
      entries: pathTo(data.entries, data.leafId).filter(isTranscriptEntry), startAt, ignoreEscapeUntil: startAt ? undefined : Date.now() + 500,
      siblingPaths: (id) => siblingBranchPaths(index, id), branchCount: (id) => leaves.get(id) ?? 1, branchesAt: (id) => forkSiblings(index, id).length + 1,
      onSelect: (id) => calls.current.onPick(id), onCancel: () => calls.current.onClose(),
    })).props;
  }, [data, startAt]);
  usePickerKeys((key) => { const taken = picker.onKey(key); redraw(); return taken; });
  const press = (...ids: string[]) => { for (const id of ids) picker.onKey({ id, kind: "press" }); redraw(); };
  const term = picker.term();
  const spot = `${term.counter.t} ${term.columns.findIndex((c) => c.active)} ${term.filter?.text ?? ""}`;
  useLayoutEffect(() => { page.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" }); }, [spot]);
  const filtering = term.filter !== undefined;
  return (
    <>
      {term.filter && <div className="picker-top"><Field label="Filter" placeholder="words…" line={term.filter} onReplace={(text) => { for (const id of ["end", "ctrl+u"]) picker.onKey({ id }); if (text) picker.onKey({ id: "text", text }); redraw(); }} /></div>}
      <div ref={page} className="rewind-page" tabIndex={-1}>
        {term.truncated && !filtering && <button type="button" className="link" onClick={() => press("a")}>Load earlier turns</button>}
        {term.empty !== undefined && <p className="picker-empty muted">{brand(term.empty)}</p>}
        <Turns turns={term.turns} onPick={(from, to) => press(...steps(from, to))} />
        {term.columns.length > 0 && <div className="rewind-columns">{term.columns.map((c, i) => (
          <section key={i} data-on={c.active || undefined} aria-label={c.label}><h4>{i + 1}/{term.columns.length} · {brand(c.label)}</h4><Turns turns={c.turns} /></section>))}</div>}
      </div>
      <Bar actions={[{ id: "cancel", label: filtering ? "Show all" : "Cancel", keys: ["esc"] }, { id: "rewind", label: "Rewind here", keys: ["enter"], primary: true }]} onAction={(id) => { picker.onAction(id); redraw(); }}>
        <span className={term.counter.s === "error" ? "s-error" : "muted"} aria-live="polite">{term.counter.t}</span>
        <Hint keys={["up", "down"]}>step</Hint><Hint keys={["left", "right"]}>{term.sideLabel}</Hint>
        {!filtering && <Hint keys={["f"]}>filter</Hint>}
      </Bar>
    </>
  );
}

const steps = (from: number, to: number): string[] => (from < 0 ? [] : Array.from({ length: Math.abs(to - from) }, () => (to < from ? "up" : "down")));

function Turns({ turns, onPick }: { turns: readonly RewindTurn[]; onPick?: (from: number, to: number) => void }) {
  const drawn = turns.map((turn, i) => ({ turn, i })).filter(({ turn }) => turn.blocks.some(showsSomething));
  const now = drawn.findIndex(({ turn }) => turn.outlined);
  return <>{drawn.map(({ turn }, k) => (
    <div key={k} className={`rewind-turn ${turn.blocks[0]?.role === "user" ? "user" : ""}`} aria-current={turn.outlined || undefined} onClick={onPick && now >= 0 ? () => onPick(now, k) : undefined}>
      {turn.blocks.map((m, i) => <Said key={i} message={m} />)}
    </div>))}</>;
}

type Block = { type?: string; text?: string; name?: string; arguments?: Record<string, unknown> };
const blocksOf = (m: RewindMessage): Block[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? (m.content as Block[]) : []);
const showsSomething = (m: RewindMessage) => blocksOf(m).some((b) => (b.type === "text" ? !!b.text?.trim() : b.type === "toolCall"));
/** One message of a turn: its words, and a line for each tool it called. A tool's result is under its call in the chat, not here. */
function Said({ message }: { message: RewindMessage }) {
  if (message.role === "toolResult") return null;
  return <>{blocksOf(message).map((b, i) => (b.type === "toolCall"
    ? <p key={i} className="rewind-tool"><b>{brand(b.name ?? "")}</b> {brand(String(Object.values(b.arguments ?? {}).find((v) => typeof v === "string") ?? "").split("\n")[0])}</p>
    : b.text?.trim() ? (message.role === "user" ? <p key={i}>{unmarked(b.text)}</p> : <Markdown key={i} text={brand(b.text)} onLink={() => {}} />) : null))}</>;
}

/** The engine's question before a move that leaves work behind (pin `modes/controllers/selector-controller.ts` 1783-1804). */
function SummaryQuestion({ onAnswer }: { onAnswer: (how: { summarize: boolean; instructions?: string } | null) => void }) {
  const [custom, setCustom] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (custom === null) first.current?.focus(); }, [custom]);
  usePickerKeys((key) => {
    if (key.id === "escape") { if (custom === null) onAnswer(null); else setCustom(null); return true; }
    if (custom !== null || (key.id !== "up" && key.id !== "down")) return false;
    const all = [...document.querySelectorAll<HTMLButtonElement>(".summary-question button")];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + (key.id === "up" ? all.length - 1 : 1)) % all.length]?.focus();
    return true;
  });
  if (custom !== null) return <>
    <div className="summary-question"><label htmlFor="summary-words">Custom summarization instructions</label><textarea id="summary-words" autoFocus rows={5} value={custom} onChange={(e) => setCustom(e.target.value)} /></div>
    <Bar actions={[{ id: "back", label: "Back", keys: ["esc"] }, { id: "go", label: "Summarize", primary: true }]} onAction={(id) => (id === "back" ? setCustom(null) : onAnswer({ summarize: true, instructions: custom }))} />
  </>;
  return <div className="summary-question"><h4>Summarize branch?</h4>
    <button ref={first} type="button" className="btn" onClick={() => onAnswer({ summarize: false })}>No summary</button>
    <button type="button" className="btn" onClick={() => onAnswer({ summarize: true })}>Summarize</button>
    <button type="button" className="btn" onClick={() => setCustom("")}>Summarize with custom prompt</button>
  </div>;
}
