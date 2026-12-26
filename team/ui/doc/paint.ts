// What is drawn over the text and never written into it: where others are, what the AI wrote, places that need a look.
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import * as Y from "yjs";
import { typeId } from "../../src/live/rebuild.ts";
import { hueOf } from "../parts.tsx";
import type { Binding } from "./bind.ts";
import { answersIn, lettersBy, oddPlaces, type Answer, type OddPlace, type Stretch } from "./letters.ts";
import type { DocSource, Place } from "./source.ts";
import { answerWords, stayedWords } from "./words.ts";

export const SEEN_MS = 5000, FADED_MS = 60_000;
const key = new PluginKey<DecorationSet>("drawn over the text");
/** `seen`: it was on screen for 5 seconds with the window in front. `faded`: normal text from now on. */
export type Age = "new" | "seen" | "faded";
export interface Stayed { step: string; who: string; stretches: () => Stretch[] }
export interface Hands { undo(a: Answer): void; keep(p: OddPlace, side: "mine" | "theirs" | "both" | "edit"): void }

function el(tag: string, cls: string, ...kids: (HTMLElement | string)[]): HTMLElement { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; }
function button(text: string, label: string, run: () => void, cls = "k-button"): HTMLElement {
  const b = el("button", cls, text) as HTMLButtonElement; b.type = "button"; if (label !== text) b.setAttribute("aria-label", label);
  b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", (e) => { e.preventDefault(); run(); }); return b;
}

export class Paint {
  private view: EditorView | null = null;
  shown: Answer[] = [];
  private texts: Map<string, Y.XmlText> | null = null;
  constructor(private readonly source: DocSource, private readonly binding: Binding, private readonly age: (step: string) => Age, private readonly stayed: () => Stayed[], private readonly settled: ReadonlySet<object>, private readonly hands: Hands) {}

  plugin(): Plugin {
    return new Plugin<DecorationSet>({
      key,
      state: { init: () => DecorationSet.empty, apply: (tr, was) => (tr.getMeta(key) as DecorationSet | undefined) ?? (tr.docChanged ? was.map(tr.mapping, tr.doc) : was) },
      props: { decorations: (s) => key.getState(s) },
      view: (v) => { this.view = v; return { destroy: () => { this.view = null; } }; },
    });
  }
  /** Draws everything anew. Not while a letter is being composed: that would touch its text. */
  draw(): void {
    const v = this.view;
    if (!v || v.composing) return;
    this.texts = null;
    const next = DecorationSet.create(v.state.doc, [...this.ai(v.state), ...this.places(v.state), ...this.left(v.state), ...this.carets(v.state)]);
    this.texts = null;
    v.dispatch(v.state.tr.setMeta(key, next).setMeta("addToHistory", false));
  }

  /** Editor positions of stretches in the live document. */
  spans(l: readonly Stretch[]): { from: number; to: number }[] {
    if (!l.length) return [];
    if (!this.texts) {
      const all = this.texts = new Map<string, Y.XmlText>();
      const walk = (t: Y.XmlFragment) => { for (const k of t.toArray()) if (k instanceof Y.XmlText) { const id = this.source.host.view.realId(k); if (id) all.set(id, k); } else if (k instanceof Y.XmlFragment) walk(k); };
      walk(this.binding.root);
    }
    const here = this.texts;
    return l.flatMap((s) => { const t = here.get(typeId(s.text)), p = t ? this.binding.pos(t, 0) : null; return p === null ? [] : [{ from: p + s.from, to: p + s.to }]; }).sort((a, b) => a.from - b.from);
  }
  private ai(state: EditorState): Decoration[] {
    const { copy } = this.source.host, out: Decoration[] = [];
    this.shown = answersIn(copy).filter((a) => !a.gone && this.age(a.step) !== "faded");
    for (const a of this.shown) {
      const age = this.age(a.step), spans = this.spans(lettersBy(copy.doc, a.changes)), blocks = new Map<number, { size: number; letters: number; inner: number }>();
      for (const { from, to } of spans) {
        const $ = state.doc.resolve(from), at = $.before(), b = blocks.get(at) ?? { size: $.parent.nodeSize, inner: $.parent.content.size, letters: 0 };
        b.letters += to - from; blocks.set(at, b);
        out.push(Decoration.inline(from, to, { class: `ai-w ${age}` }));
      }
      const name = this.source.people().find((p) => p.id === (this.source.askedBy?.(a.step) ?? a.by))?.name ?? "someone who left", tops: number[] = [];
      for (const [at, b] of blocks) {
        out.push(Decoration.node(at, at + b.size, { class: `ai-b ${age}${b.letters >= b.inner ? " whole" : ""}`, role: "group", "aria-label": `Written by the AI, asked by ${name}`, "data-step": a.step }));
        const $ = state.doc.resolve(at), i = $.index(0); if (tops[tops.length - 1] !== i) tops.push(i);
      }
      // One line of words and one Undo under each run of blocks.
      const whole = [...blocks].every(([, b]) => b.letters >= b.inner);
      tops.forEach((i, n) => {
        if (tops[n + 1] === i + 1) return;
        let pos = 0; for (let k = 0; k <= i; k++) pos += state.doc.child(k).nodeSize;
        const words = answerWords(name, this.source.ai()?.doing === "writing" && a === this.shown[this.shown.length - 1] ? "writing" : this.source.writtenAt(a.step)), undo = a.by === this.source.me().id;
        out.push(Decoration.widget(pos, () => { const f = el("div", `ai-foot ${age}${whole ? " whole" : ""}`, el("span", "", words)); f.contentEditable = "false"; if (undo) f.append(button("Undo", `Undo what the AI wrote, asked by ${name}`, () => this.hands.undo(a))); return f; }, { side: -1, key: `${a.step}:${n}:${age}:${words}`, ignoreSelection: true, stopEvent: () => true }));
      });
    }
    return out;
  }
  private places(state: EditorState): Decoration[] {
    const { host } = this.source, { log } = host.copy, out: Decoration[] = [];
    const of = this.source.meetings().filter((m) => !this.settled.has(m)).map((m) => ({ said: m, who: m.who, mine: m.mine.flatMap((id) => log.get(id) ?? []), theirs: m.theirs.flatMap((id) => log.get(id) ?? []) }));
    for (const p of oddPlaces(host.copy.doc, of)) {
      const [s] = this.spans([p]);
      if (!s) continue;
      const other = this.source.people().find((x) => x.id === p.meeting.who)?.name ?? "someone who left", $ = state.doc.resolve(s.from);
      out.push(Decoration.inline(s.from, s.to, { class: "look", "data-look": "1" }));
      out.push(Decoration.widget($.after(1), () => {
        const line = (name: string, words: string, label: string, side: "mine" | "theirs") => { const w = el("p", "", words); w.dir = "auto"; return el("div", "t-row", el("b", "", name), w, button(label, `${label}: ${words}`, () => this.hands.keep(p, side))); };
        const box = el("section", "inplace", el("p", "note", `You and ${other} both changed this sentence`), line("You", p.mine, "Keep mine", "mine"), line(other, p.theirs, `Keep ${other}'s`, "theirs"), el("div", "t-row", button("Edit it myself", "Edit it myself", () => this.hands.keep(p, "edit")), button("Leave both", "Leave both", () => this.hands.keep(p, "both"), "btn quiet")));
        box.contentEditable = "false"; box.setAttribute("aria-label", `Needs a look: you and ${other} both changed this`); return box;
      }, { side: -1, key: `odd:${p.mine}:${p.theirs}`, ignoreSelection: true, stopEvent: () => true }));
    }
    return out;
  }
  /** Words typed inside an AI text that was taken back. */
  private left(state: EditorState): Decoration[] {
    return this.stayed().flatMap((x) => {
      const spans = this.spans(x.stretches()), last = spans[spans.length - 1];
      if (!last) return [];
      const words = stayedWords(x.who === this.source.me().id ? "You" : this.source.people().find((p) => p.id === x.who)?.name ?? "Someone who left");
      return [...spans.map((s) => Decoration.inline(s.from, s.to, { class: "look" })), Decoration.widget(state.doc.resolve(last.from).after(1), () => { const n = el("p", "note stayed", words); n.contentEditable = "false"; return n; }, { side: -1, key: `stayed:${x.step}:${x.who}`, ignoreSelection: true })];
    });
  }

  // ---- carets ----
  private at(p: Place | undefined): number | null {
    const { host } = this.source; let r: Y.AbsolutePosition | null = null;
    try { if (p) r = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(p), host.copy.doc); } catch { return null; } // said by another computer: a place that can't be
    if (!(r?.type instanceof Y.XmlText)) return null;
    const [s] = this.spans([{ text: r.type, from: r.index, to: r.index }]);
    return s?.from ?? null;
  }
  /** The own place, as others can read it. Null when it is in something that is not a text. */
  placeOf(pos: number): Place | null {
    const p = this.binding.place(pos), id = p && this.source.host.view.realId(p.text);
    if (!p || !id) return null;
    const [client, clock] = id.split(":").map(Number), it = Y.getItem(this.source.host.copy.doc.store, Y.createID(client!, clock!));
    if (!(it instanceof Y.Item) || !(it.content instanceof Y.ContentType)) return null;
    return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(it.content.type, p.at, -1));
  }
  private carets(state: EditorState): Decoration[] {
    const me = this.source.me().id;
    return this.source.here().flatMap((h) => {
      const head = h.person === me ? null : this.at(h.head), anchor = this.at(h.anchor), who = this.source.people().find((p) => p.id === h.person);
      if (head === null || !who) return [];
      const hue = hueOf(who.id), $ = state.doc.resolve(head), out = [Decoration.node($.before(1), $.after(1), { class: "near" }), Decoration.widget(head, () => { const c = el("span", "t-caret", el("i", "", who.name)); c.style.setProperty("--who", hue); c.setAttribute("aria-hidden", "true"); return c; }, { side: 1, key: `${who.id}:${h.moved}`, ignoreSelection: true })];
      if (anchor !== null && anchor !== head) out.push(Decoration.inline(Math.min(anchor, head), Math.max(anchor, head), { class: "theirs", style: `--who:${hue}` }));
      return out;
    });
  }
}
