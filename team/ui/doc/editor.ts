// One open document in the page: the editor bound to LiveHost, half-typed letters, undo, what is drawn over the text, and the
// place on the page while others write. React only draws around it (screen.tsx).
import { Editor } from "@tiptap/core";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { DecorationSet, Decoration, type EditorView } from "@tiptap/pm/view";
import { ROOT } from "../../src/live/blocks.ts";
import { Binding } from "./bind.ts";
import type { LiveChange } from "../../src/live/changes.ts";
import { answersIn, mayHide, typedInside, type Answer, type OddPlace } from "./letters.ts";
import { FADED_MS, Paint, SEEN_MS, type Age, type Stayed } from "./paint.ts";
import { plainHtml, whole } from "./paste.ts";
import { extensions } from "./schema.ts";
import type { DocSource } from "./source.ts";

/** The input method's last letters reach the editor a moment after it says it is done. */
const AFTER_COMPOSING_MS = 30;

export class DocEditor {
  readonly editor: Editor;
  readonly binding: Binding;
  readonly paint: Paint;
  /** The editor wrote while a colleague's change arrived. It is read only from then on. */
  stopped = false;
  private readonly seen = new Map<string, number>();
  private readonly watching = new Map<string, number>();
  private readonly settled = new Set<object>();
  private stays: Stayed[] = [];
  /** Words that are kept but have no place to be shown in: their paragraph was taken away at the same moment. */
  lost: { id: string; words: string; by: string }[] = [];
  private readonly checked = new WeakSet<LiveChange>();
  private frame = 0;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly stop: () => void;
  private readonly opened = Date.now();

  constructor(private readonly source: DocSource, place: HTMLElement, private readonly scroller: HTMLElement, private readonly changed: () => void) {
    const { host, gate } = source;
    try { for (const [k, t] of Object.entries(JSON.parse(source.note("ai-seen") || "{}") as Record<string, number>)) this.seen.set(k, t); } catch { /* unreadable: everything counts as new */ }
    const live = host.doc.getXmlFragment(ROOT);
    this.editor = new Editor({
      element: place, injectCSS: false, extensions, enableContentCheck: false, content: null,
      editorProps: {
        attributes: { "aria-label": source.title(), role: "textbox", "aria-multiline": "true", dir: "auto", spellcheck: "true" },
        transformPastedHTML: plainHtml, transformPastedText: whole,
        handleKeyDown: (_, e) => this.keyDown(e),
        handleDOMEvents: {
          beforeinput: (_, e) => { if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return false; e.preventDefault(); if (e.inputType === "historyUndo") this.undo(); else this.redo(); return true; },
          compositionstart: (v) => { gate.compose(this.binding.typeOf(v.state.selection.$from.parent) ?? null); return false; },
          compositionend: (v) => { this.later(() => { if (!v.composing) { gate.done(); this.redraw(); } }, AFTER_COMPOSING_MS); return false; },
          blur: (v) => { this.later(() => { if (!v.composing) gate.done(); }, AFTER_COMPOSING_MS); return false; },
        },
      },
    });
    const { schema, view, state } = this.editor, binding = this.binding = new Binding(live, schema);
    this.paint = new Paint(source, binding, (step) => this.age(step), () => this.stays, this.settled, { undo: (a) => this.undoAnswer(a), keep: (p, side) => this.keep(p, side) });
    binding.onWrite = (alone) => { if (alone) host.close(); this.redraw(); };
    binding.onArrive = (v) => { this.redraw(); return this.holdPlace(v); };
    view.updateState(EditorState.create({ doc: binding.read(), plugins: [...state.plugins, this.empty(), binding.plugin(), this.paint.plugin()] }));
    host.view.onStopped = () => { this.stopped = true; this.allow(); this.changed(); };
    this.editor.on("selectionUpdate", () => this.tellCaret());
    this.editor.on("blur", () => host.close());
    this.stop = source.subscribe(() => { this.allow(); this.redraw(); }); this.allow();
    for (const c of host.copy.log.values()) this.checked.add(c); // what was hidden before today is in History
    this.timer(500, () => { this.look(); this.lookForLost(); });
    this.redraw();
  }
  destroy(): void { this.stop(); cancelAnimationFrame(this.frame); for (const t of this.timers) { clearTimeout(t); clearInterval(t); } this.source.gate.done(); this.source.host.close(); this.source.host.view.onStopped = null; this.binding.destroy(); this.editor.destroy(); }
  /** Nothing can be written here: this LiOS can't show a part of it, or this person may only read. */
  get readOnly(): boolean { return this.stopped || this.source.canWrite?.() === false; }
  private allow(): void { if (this.editor.isEditable === this.readOnly) this.editor.setEditable(!this.readOnly, false); }
  private later(fn: () => void, ms: number): void { const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms); this.timers.add(t); }
  private timer(ms: number, fn: () => void): void { this.timers.add(setInterval(fn, ms)); }

  /** Once per frame at most, whatever happened. */
  redraw(): void { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; if (!this.editor.isDestroyed) { this.paint.draw(); this.tellCaret(); this.changed(); } }); }
  private empty(): Plugin {
    return new Plugin({ props: { attributes: (s) => ({ class: s.doc.childCount > 300 ? "long" : "" }), decorations: (s) => (!this.readOnly && s.doc.childCount === 1 && s.doc.firstChild!.isTextblock && s.doc.firstChild!.content.size === 0 ? DecorationSet.create(s.doc, [Decoration.node(0, 2, { class: "start", "data-say": "Start typing…" })]) : null) } });
  }

  // ---- undo: never new typing ----
  private keyDown(e: KeyboardEvent): boolean {
    if (e.isComposing || !(e.metaKey || e.ctrlKey) || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (k === "z") { if (e.shiftKey) this.redo(); else this.undo(); return true; }
    if (k === "y" && e.ctrlKey) { this.redo(); return true; }
    return false;
  }
  private finishLetter(): void { const { view } = this.editor; if (view.composing) { view.dom.blur(); view.focus(); } }
  undo(): void { this.finishLetter(); this.source.gate.whenFree(() => this.answers(() => this.whereItChanged(() => this.source.host.undo()))); }
  redo(): void { this.finishLetter(); this.source.gate.whenFree(() => this.answers(() => this.whereItChanged(() => this.source.host.redo()))); }
  /** The caret goes to what came or went, as people expect from undo. */
  private whereItChanged(fn: () => boolean): void {
    const { view } = this.editor, before = view.state.doc;
    if (!fn() || view.state.doc === before) return;
    const after = view.state.doc, start = before.content.findDiffStart(after.content), end = before.content.findDiffEnd(after.content);
    if (start === null || !end) return;
    this.editor.commands.setTextSelection(Math.max(start, end.b)); this.editor.commands.scrollIntoView(); this.redraw();
  }
  undoAnswer(a: Answer): void { if (this.source.host.writing === a.step) this.source.stopAi(); this.finishLetter(); this.source.gate.whenFree(() => this.answers(() => this.source.host.setEffect(a.ids, false))); }
  putBack(a: Answer): void { this.finishLetter(); this.source.gate.whenFree(() => this.answers(() => this.source.host.setEffect(a.ids, true))); }
  /** Undoes or puts back; if an AI answer goes with it, the words people typed inside it are marked. */
  private answers<T>(fn: () => T): T {
    const { copy } = this.source.host, there = new Set(answersIn(copy).filter((a) => !a.gone).map((a) => a.step)), result = fn();
    for (const a of answersIn(copy)) if (a.gone === there.has(a.step)) {
      this.stays = this.stays.filter((s) => s.step !== a.step);
      if (a.gone) for (const { by } of typedInside(copy, a.changes)) this.stays.push({ step: a.step, who: by, stretches: () => typedInside(copy, a.changes).find((y) => y.by === by)?.stretches ?? [] });
    }
    this.redraw(); return result;
  }

  // ---- two people in one sentence ----
  private keep(p: OddPlace, side: "mine" | "theirs" | "both" | "edit"): void {
    const { host } = this.source, view = this.editor.view;
    if (side === "both" || side === "edit") {
      this.settled.add(p.meeting.said);
      if (side === "edit") { const l = view.dom.querySelector(".look"); if (l) this.editor.commands.setTextSelection(view.posAtDOM(l, 0)); }
      view.focus(); this.redraw(); return;
    }
    host.close();
    const at = this.paint.spans((side === "mine" ? p.letters.theirs : p.letters.mine).map(([from, to]) => ({ text: p.text, from, to })));
    const tr = view.state.tr; for (const s of at.reverse()) tr.delete(s.from, s.to);
    view.dispatch(tr); host.close(); this.settled.add(p.meeting.said); view.focus(); this.redraw();
  }

  // ---- what this person has seen of the AI's writing ----
  private age(step: string): Age { const t = this.seen.get(step); return t === undefined ? "new" : t < this.opened || Date.now() - t >= FADED_MS ? "faded" : "seen"; }
  private look(): void {
    const front = document.visibilityState === "visible" && document.hasFocus(), box = this.scroller.getBoundingClientRect(), now = Date.now();
    let news = false;
    for (const a of this.paint.shown) {
      if (this.seen.has(a.step)) { news ||= this.age(a.step) === "faded"; continue; }
      const there = front && [...this.editor.view.dom.querySelectorAll<HTMLElement>("[data-step]")].some((e) => { if (e.dataset.step !== a.step) return false; const r = e.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
      if (!there) { this.watching.delete(a.step); continue; }
      const since = this.watching.get(a.step);
      if (since === undefined) this.watching.set(a.step, now);
      else if (now - since >= SEEN_MS) { this.seen.set(a.step, now); this.watching.delete(a.step); this.source.note("ai-seen", JSON.stringify(Object.fromEntries(this.seen))); news = true; }
    }
    if (news) this.redraw();
  }

  // ---- words without a place ----
  private lookForLost(): void {
    const { copy } = this.source.host;
    if (this.editor.view.composing || copy.openUpdate()) return;
    const fresh = [...copy.log.values()].filter((c) => !this.checked.has(c));
    if (!fresh.length) return;
    for (const c of fresh) this.checked.add(c);
    if (!mayHide(copy, fresh)) return;
    const me = this.source.me().id, done = new Set(this.source.note("lost-done").split("\n")), by = new Map<string, { id: string; words: string; by: string }>();
    for (const h of copy.hidden()) {
      const author = copy.log.get(h.change)?.author ?? "", hider = copy.log.get(h.because)?.author;
      if (h.what !== "text" || !h.text.trim() || (author !== me && hider !== me) || done.has(h.change)) continue; // the two it concerns are asked, nobody else
      const was = by.get(h.change); if (was) was.words += h.text; else by.set(h.change, { id: h.change, words: h.text, by: author });
    }
    this.lost = [...by.values()]; this.changed();
  }
  /** Puts them in as new words at the caret, or leaves them out. They stay in History either way. */
  settleLost(id: string, add: boolean): void {
    const x = this.lost.find((l) => l.id === id);
    if (!x) return;
    if (add) { this.source.host.close(); this.editor.chain().focus().insertContent({ type: "text", text: x.words }).run(); this.source.host.close(); }
    this.source.note("lost-done", `${this.source.note("lost-done")}\n${id}`.trim()); this.lost = this.lost.filter((l) => l !== x); this.changed();
  }

  // ---- the place on the page ----
  /** While others write above, the line one reads or writes stays where it is on the screen. */
  private holdPlace(view: EditorView): () => void {
    const { scroller } = this, box = scroller.getBoundingClientRect(), head = view.state.selection.head;
    if (scroller.scrollTop <= 0) return () => {};
    const caret = view.hasFocus() ? view.coordsAtPos(head) : null;
    if (caret && caret.bottom > box.top && caret.top < box.bottom) return () => { scroller.scrollTop += view.coordsAtPos(view.state.selection.head).top - caret.top; };
    const blocks = view.dom.children; let lo = 0, hi = blocks.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (blocks[m]!.getBoundingClientRect().bottom > box.top) hi = m; else lo = m + 1; }
    const first = blocks[lo], top = first?.getBoundingClientRect().top;
    return () => { if (first?.isConnected && top !== undefined) scroller.scrollTop += first.getBoundingClientRect().top - top; };
  }
  private tellCaret(): void {
    const { view } = this.editor, s = view.state.selection;
    if (view.composing) return;
    const head = view.hasFocus() ? this.paint.placeOf(s.head) : null, anchor = head && (s.empty ? head : this.paint.placeOf(s.anchor));
    this.source.caret(head && anchor ? { anchor, head } : null);
  }
}
