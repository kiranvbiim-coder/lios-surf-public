// Between the live document (LiveView.doc, Yjs) and the editor (ProseMirror). y-tiptap's binding was read first and is not used:
// it deletes parts the editor cannot show, moves text between text nodes while reading, and swaps the whole document for every
// arriving change (docs/document-screen.md). Here reading never writes, and a change reaches the editor as the steps that differ.
import { Fragment, Slice, type Mark, type Node, type Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { AddMarkStep, RemoveMarkStep, ReplaceAroundStep } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { simpleDiffStringWithCursor } from "lib0/diff";
import * as Y from "yjs";
import { sameCells } from "./tables.ts";

/** Set on transactions that carry a colleague's change, a refusal or an undo into the editor. */
export const REMOTE = "from the live document";
type Attrs = Record<string, unknown>;
interface Run { s: string; attrs: Attrs }
/** `insert`: letters, or for a list of parts the new parts. */
interface Delta { retain?: number; delete?: number; insert?: string | unknown[]; attributes?: Attrs }
type Deltas = Map<Y.AbstractType<any>, Delta[]>;
interface Op { from: number; to: number; put?: Fragment; mark?: { add: Mark[]; drop: string[] } }

// ---- how a block is written down ----
// A heading is a paragraph with a level, so that making one keeps the words themselves, whoever is typing in them.
// A line break inside a paragraph is one letter, U+2028 "line separator", so that a paragraph is text and nothing else. (Not "\n":
// Yjs drops one at the end of a text when `applyDelta` is given `sanitize: false`.)
const BREAK = "\u2028";
// A header cell is a cell with a mark, for the same reason: making a row a header takes nobody's words or caret out of it.
const nameOf = (n: Node) => (n.type.name === "heading" ? "paragraph" : n.type.name === "tableHeader" ? "tableCell" : n.type.name);
/** Fields a table may work out to: every command and every letter in it goes through all of them. */
const FIELDS_MAX = 1_000_000;
function fieldsOf(t: Y.XmlElement, spans: boolean): number {
  const rows = t.toArray(), width = new Array<number>(rows.length).fill(0);
  rows.forEach((r, i) => { if (r instanceof Y.XmlElement) for (const c of r.toArray()) { const size = (k: string) => (spans && c instanceof Y.XmlElement && (small(c.getAttribute(k)) as number | undefined)) || 1, wide = size("colspan"); for (let j = i, end = Math.min(rows.length, i + size("rowspan")); j < end; j++) width[j]! += wide; } });
  return rows.length * width.reduce((a, b) => Math.max(a, b), 0);
}
const small = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 100 ? v : undefined);
/** Only what differs from the default is written. */
function attrsOf(n: Node): Attrs {
  const out: Attrs = {};
  for (const [k, spec] of Object.entries(n.type.spec.attrs ?? {})) { const v = n.attrs[k]; if (v !== null && v !== undefined && (n.type.name === "heading" || JSON.stringify(v) !== JSON.stringify((spec as { default?: unknown }).default))) out[k] = v; }
  if (n.type.name === "tableHeader") out.head = true;
  return out;
}
const marksOf = (n: Node): Attrs => Object.fromEntries(n.marks.map((m) => [m.type.name, m.attrs]));
const runsOf = (block: Node): Run[] => block.content.content.map((n) => ({ s: n.isText ? n.text! : BREAK, attrs: marksOf(n) }));
const plain = (t: Y.XmlText): string => t.toDelta().map((d: { insert: unknown }) => (typeof d.insert === "string" ? d.insert : "")).join("");
function wordsIn(y: Y.AbstractType<any>): string {
  if (y instanceof Y.XmlText) return plain(y);
  return y instanceof Y.XmlFragment ? y.toArray().map((k) => wordsIn(k as Y.AbstractType<any>)).filter(Boolean).join(" ") : "";
}

export class Binding {
  /** The editor's block for each Yjs element and back. Same object means unchanged. */
  private readonly nodes = new Map<Y.AbstractType<any>, Node>();
  private readonly types = new WeakMap<Node, Y.XmlFragment>();
  private view: EditorView | null = null;
  /** Tables whose joined cells are shown as single ones, since together they would be too many. */
  private readonly narrow = new WeakSet<Y.AbstractType<any>>();
  /** How often an arriving change had to be given as one replacement (`coarse`). For tests. */
  coarse = 0;
  /** Called before the person's edit is written. `alone`: it is an undo step of its own (format, paste, list), and this is called after it too. */
  onWrite: (alone: boolean) => void = () => {};
  /** Called around a change from outside; the return value runs after the editor has drawn it. */
  onArrive: (view: EditorView) => (() => void) | void = () => {};
  private readonly arrived = (events: Y.YEvent<any>[], tr: Y.Transaction) => {
    Y.iterateDeletedStructs(tr, tr.deleteSet, (s) => { if (s instanceof Y.Item && s.content instanceof Y.ContentType) this.nodes.delete(s.content.type); }); // also what this person deleted
    if (tr.origin !== this) this.receive(events, tr);
  };

  constructor(readonly root: Y.XmlFragment, private readonly schema: Schema) { root.observeDeep(this.arrived); }
  destroy(): void { this.root.unobserveDeep(this.arrived); this.view = null; }

  /** The Yjs element behind a block of the editor. */
  typeOf(n: Node): Y.XmlFragment | undefined { return this.types.get(n); }
  nodeOf(t: Y.AbstractType<any>): Node | undefined { return this.nodes.get(t); }
  private link(y: Y.XmlFragment, n: Node): Node { this.nodes.set(y, n); this.types.set(n, y); return n; }

  /** The text behind a place in the editor and how many letters come before it there. */
  place(pos: number): { text: Y.XmlText; at: number } | null {
    const $ = this.view?.state.doc.resolve(pos), y = $ && this.types.get($.parent);
    if (!y || !$.parent.isTextblock) return null;
    let at = $.parentOffset;
    for (const t of y.toArray() as Y.XmlText[]) { if (at <= t.length) return { text: t, at }; at -= t.length; }
    return null;
  }
  /** Where a place in a text is in the editor now. */
  pos(text: Y.AbstractType<any>, at: number): number | null {
    let y = text.parent as Y.XmlFragment | null, out = at + 1;
    for (const t of y?.toArray() ?? []) { if (t === text) break; out += (t as Y.XmlText).length; }
    for (let n = y && this.nodes.get(y); y && y !== this.root; out++) {
      const up = y.parent as Y.XmlFragment | null, over = up && this.nodes.get(up);
      if (!n || !over) return null;
      let found = false;
      for (const c of over.content.content) { if (c === n) { found = true; break; } out += c.nodeSize; }
      if (!found) return null;
      y = up; n = over;
    }
    return out - 1;
  }

  // ---- reading: never writes ----
  read(): Node {
    const kids = this.root.toArray().map((k) => this.block(k as Y.XmlElement));
    return this.link(this.root, this.schema.topNodeType.createAndFill(null, kids)!);
  }
  private block(y: Y.AbstractType<any>): Node {
    const known = this.nodes.get(y);
    if (known) return known;
    if (!(y instanceof Y.XmlElement)) return this.unshown(y);
    const attrs: Attrs = { ...y.getAttributes() }, heading = y.nodeName === "paragraph" && attrs.level !== undefined;
    if (y.nodeName === "table") {
      const wide = fieldsOf(y, true) > FIELDS_MAX; if (wide && fieldsOf(y, false) > FIELDS_MAX) return this.unshown(y);
      if (wide !== this.narrow.has(y)) { if (wide) this.narrow.add(y); else this.narrow.delete(y); for (const r of y.toArray()) if (r instanceof Y.XmlElement) { this.nodes.delete(r); for (const c of r.toArray()) this.nodes.delete(c as Y.XmlElement); } }
    }
    const single = y.nodeName === "tableCell" || y.nodeName === "tableHeader" ? this.narrow.has((y.parent as Y.XmlElement | null)?.parent as Y.XmlElement) : false;
    for (const k of ["colspan", "rowspan"]) if (k in attrs && (single || small(attrs[k]) === undefined)) delete attrs[k]; // a made-up size of a billion would stop the window
    if (heading) attrs.level = [1, 2, 3].includes(attrs.level as number) ? attrs.level : 3;
    const head = y.nodeName === "tableCell" && attrs.head === true; delete attrs.head;
    const type = this.schema.nodes[heading ? "heading" : head ? "tableHeader" : y.nodeName];
    if (!type || type.name === "unshown" || type.isText || type.isInline) return this.unshown(y);
    try {
      if (type.isTextblock) {
        if (y.toArray().some((k) => !(k instanceof Y.XmlText))) return this.unshown(y);
        return this.link(y, type.createChecked(attrs, y.toArray().flatMap((k) => this.text(k as Y.XmlText))));
      }
      const kids = y.toArray().map((k) => this.block(k as Y.XmlElement));
      // A list without an entry, a row without a cell: shown with an empty one. It is written down when the person fills it.
      const n = type.validContent(Fragment.from(kids)) ? type.createChecked(attrs, kids) : type.createAndFill(attrs, kids);
      return n ? this.link(y, n) : this.unshown(y);
    } catch { return this.unshown(y); }
  }
  private unshown(y: Y.AbstractType<any>): Node { return this.link(y as Y.XmlFragment, this.schema.nodes.unshown!.create({ text: wordsIn(y) })); }
  private text(t: Y.XmlText): Node[] {
    return (t.toDelta() as { insert: unknown; attributes?: Attrs }[]).flatMap(({ insert, attributes }) => {
      if (typeof insert !== "string") throw new Error("not text");
      const marks = this.marks(attributes);
      return insert.split(/(\u2028)/).filter(Boolean).map((s) => (s === BREAK ? this.schema.nodes.hardBreak!.create(null, null, marks) : this.schema.text(s, marks)));
    });
  }
  private marks(attrs: Attrs | undefined): Mark[] {
    return Object.entries(attrs ?? {}).flatMap(([k, v]) => { const m = this.schema.marks[k]; if (!m || v === null) return []; if (k === "link") { const { href } = Object(v) as { href?: unknown }; return typeof href === "string" ? [m.create({ href })] : []; } /* only the address is its writer's */ try { return [m.create(v as Attrs)]; } catch { return []; } });
  }

  // ---- the person's edit, into the live document ----
  /** Makes the live document read like `doc`, touching only what differs. `caret`: where in `doc` the person just typed. */
  write(doc: Node, caret: number): void { this.root.doc!.transact(() => this.children(this.root, doc, caret), this); }
  private update(y: Y.XmlFragment, n: Node, caret: number): void {
    if (this.nodes.get(y) === n) return;
    if (y instanceof Y.XmlElement) {
      const want = attrsOf(n), have = y.getAttributes() as Attrs;
      for (const k of Object.keys(have)) if (!(k in want) && (k === "level" || k === "head" || k in n.attrs)) y.removeAttribute(k); // what this version does not know stays
      for (const [k, v] of Object.entries(want)) if (JSON.stringify(have[k]) !== JSON.stringify(v)) y.setAttribute(k, v as string);
    }
    if (n.isTextblock) this.inline(y, n, caret); else this.children(y, n, caret);
    this.link(y, n);
  }
  private children(y: Y.XmlFragment, n: Node, caret: number): void {
    const ys = y.toArray() as Y.XmlFragment[], ns = n.content.content, at: number[] = [];
    let i = 0, ye = ys.length, ne = ns.length, pos = 0;
    while (i < ye && i < ne && this.nodes.get(ys[i]!) === ns[i]) i++;
    while (ye > i && ne > i && this.nodes.get(ys[ye - 1]!) === ns[ne - 1]) { ye--; ne--; }
    for (const k of ns) { at.push(pos); pos += k.nodeSize; }
    const inside = (k: number) => caret - at[k]! - (y === this.root ? 0 : 1) - 1; // the caret counted from the start of that block's content
    // Blocks that stayed as they were hold the rest in place; between two of them, changed blocks are matched.
    const where = new Map(ys.slice(i, ye).map((t, k) => [t, i + k]));
    let from = i, index = i, start = i;
    const gap = (yTo: number, nTo: number) => { index = this.gap(y, index, ys.slice(from, yTo), ns.slice(start, nTo), (k) => inside(start + k)); };
    for (let k = i; k < ne; k++) {
      const hit = where.get(this.types.get(ns[k]!) as Y.XmlFragment);
      if (hit === undefined || hit < from || this.nodes.get(ys[hit]!) !== ns[k]) continue;
      gap(hit, k); index++; from = hit + 1; start = k + 1;
    }
    gap(ye, ne);
    this.link(y, n);
  }
  /** Makes `ys` (at `index` in `y`) read like `ns`. Returns where it ends. */
  private gap(y: Y.XmlFragment, index: number, ys: Y.XmlFragment[], ns: Node[], caret: (k: number) => number): number {
    const last: [Y.XmlFragment, Node, number][] = [], left = ns.map((n, k) => ({ n, k }));
    while (ys.length && left.length) {
      const a = left[0]!, b = left[left.length - 1]!, l = this.alike(ys[0]!, a.n), r = ys.length === left.length ? -1 : this.alike(ys[ys.length - 1]!, b.n);
      if (l < 0 && r < 0) { y.delete(index, 1); ys.shift(); y.insert(index++, [this.made(a.n)]); left.shift(); }
      else if (r > l) { last.push([ys.pop()!, b.n, caret(b.k)]); left.pop(); } // the longer part of a divided paragraph keeps its letters
      else { this.update(ys.shift()!, a.n, caret(a.k)); index++; left.shift(); }
    }
    if (ys.length) y.delete(index, ys.length);
    if (left.length) { y.insert(index, left.map(({ n }) => this.made(n))); index += left.length; }
    for (const [t, n, c] of last) this.update(t, n, c);
    return index + last.length;
  }
  /** How much of a block would be kept by writing `n` into it; -1: it can't be. */
  private alike(y: Y.XmlFragment, n: Node): number {
    if (!(y instanceof Y.XmlElement) || y.nodeName !== nameOf(n) || this.nodes.get(y)?.type.name === "unshown") return -1;
    if (!n.isTextblock) { const kids = new Set(y.toArray().map((k) => this.nodes.get(k as Y.XmlElement))); return n.content.content.filter((c) => kids.has(c)).length; }
    const a = wordsIn(y), b = runsOf(n).map((r) => r.s).join(""), d = simpleDiffStringWithCursor(a, b, a.length);
    return a.length - d.remove;
  }
  private made(n: Node): Y.XmlElement {
    if (n.type.name === "unshown") { const p = new Y.XmlElement("paragraph"); p.insert(0, [new Y.XmlText(n.attrs.text as string)]); return p; } // a pasted copy of it: its words
    const y = new Y.XmlElement(nameOf(n));
    for (const [k, v] of Object.entries(attrsOf(n))) y.setAttribute(k, v as string);
    if (n.isTextblock) { if (n.childCount) { const t = new Y.XmlText(); t.applyDelta(runsOf(n).map((r) => ({ insert: r.s, attributes: r.attrs }))); y.insert(0, [t]); } }
    else y.insert(0, n.content.content.map((c) => this.made(c)));
    this.link(y, n);
    return y;
  }
  /** The words of one paragraph. Two people who began the same empty paragraph left two texts in it: each keeps its own letters. */
  private inline(y: Y.XmlFragment, n: Node, caret: number): void {
    const texts = y.toArray() as Y.XmlText[], runs = runsOf(n), next = runs.map((r) => r.s).join("");
    if (!texts.length) { if (next) { const t = new Y.XmlText(); y.insert(0, [t]); t.applyDelta(runs.map((r) => ({ insert: r.s, attributes: r.attrs }))); } return; }
    const now = texts.map(plain), d = simpleDiffStringWithCursor(now.join(""), next, Math.max(0, caret)), starts: number[] = [];
    let at = 0, put = false;
    // Typing: the diff may start left of what was typed when letters repeat ("aa|a"), the caret says where it was.
    const cut = (from: number, to: number) => { const out: Run[] = []; let p = 0; for (const r of runs) { const a = Math.max(from, p), b = Math.min(to, p + r.s.length); if (a < b) out.push({ s: r.s.slice(a - p, b - p), attrs: r.attrs }); p += r.s.length; } return out; };
    texts.forEach((t, k) => {
      starts.push(at);
      const len = now[k]!.length, a = Math.max(d.index - at, 0), b = Math.min(d.index + d.remove - at, len), ops: Record<string, unknown>[] = [];
      const here = !put && d.index <= at + len;
      if (a > 0) ops.push({ retain: Math.min(a, len) });
      if (here && d.insert) for (const r of cut(d.index, d.index + d.insert.length)) ops.push({ insert: r.s, attributes: r.attrs });
      if (here) put = true;
      if (b > a) ops.push({ delete: b - a });
      if (ops.some((o) => !("retain" in o))) t.applyDelta(ops);
      at += len;
    });
    // Bold and the like, only where it differs.
    let p = 0;
    for (const t of texts) {
      const ops: Record<string, unknown>[] = []; let changed = false;
      for (const r of t.toDelta() as { insert: string; attributes?: Attrs }[]) {
        for (const want of cut(p, p + r.insert.length)) {
          const have = r.attributes ?? {}, diff: Attrs = {};
          for (const k of Object.keys(have)) if (!(k in want.attrs) && k in this.schema.marks) diff[k] = null;
          for (const [k, v] of Object.entries(want.attrs)) if (JSON.stringify(have[k]) !== JSON.stringify(v)) diff[k] = v;
          changed ||= Object.keys(diff).length > 0;
          ops.push({ retain: want.s.length, ...(Object.keys(diff).length ? { attributes: diff } : {}) });
        }
        p += r.insert.length;
      }
      if (changed) t.applyDelta(ops);
    }
  }

  // ---- everyone else's change, into the editor ----
  private receive(events: Y.YEvent<any>[], tr: Y.Transaction): void {
    const deltas: Deltas = new Map(events.map((e) => [e.target as Y.AbstractType<any>, e.changes.delta as Delta[]]));
    for (const t of tr.changedParentTypes.keys()) this.nodes.delete(t);
    const { view } = this;
    if (!view) return;
    const now = view.state.doc, next = this.read();
    let out = view.state.tr;
    try {
      const ops: Op[] = [];
      this.blocks(now, next, 0, ops, deltas);
      if (!ops.length && next.eq(now)) { this.settled(next, now); return; } // the same words can still be other letters ("xx": one went, one came), and the caret stays behind its own
      for (const o of ops.reverse()) apply(out, o);
      if (!out.doc.eq(next)) throw new Error("not the same");
    } catch { this.coarse++; out = coarse(view.state, next); }
    this.settled(next, out.doc);
    if (!view.composing && view.state.storedMarks) out.setStoredMarks(view.state.storedMarks);
    keepSelection(view.state, out);
    const after = this.onArrive(view);
    view.dispatch(out.setMeta(REMOTE, true).setMeta("addToHistory", false));
    after?.();
  }
  /** Steps that turn the children of `a` into those of `b`; positions are those before any of them. */
  private blocks(a: Node, b: Node, pos: number, ops: Op[], deltas: Deltas): void {
    const as = a.content.content, bs = b.content.content, coming = new Set(bs.map((n) => this.types.get(n)));
    let i = 0, j = 0, at = pos;
    while (i < as.length || j < bs.length) {
      const x = as[i], y = bs[j], t = x && this.types.get(x);
      if (x && x === y) { at += x.nodeSize; i++; j++; continue; }
      if (x && y && t && t === this.types.get(y) && x.isTextblock === y.isTextblock && x.isAtom === y.isAtom) {
        if (x.isAtom) { if (!x.eq(y)) ops.push({ from: at, to: at + x.nodeSize, put: Fragment.from(y) }); }
        else {
          if (!x.sameMarkup(y)) ops.push({ from: at, to: -1, put: Fragment.from(y) });
          if (x.isTextblock) this.words(x, y, at + 1, ops, t, deltas); else this.blocks(x, y, at + 1, ops, deltas);
        }
        at += x.nodeSize; i++; j++; continue;
      }
      // Something went or came here: everything up to the next block that stays, as one step.
      const from = at, put: Node[] = [];
      const staying = (n: Node | undefined) => { const k = n && this.types.get(n); return n !== undefined && k !== undefined && coming.has(k); };
      while (i < as.length && !staying(as[i])) at += as[i++]!.nodeSize;
      const stay = i < as.length ? this.types.get(as[i]!) : undefined;
      while (j < bs.length && !(stay && this.types.get(bs[j]!) === stay)) put.push(bs[j++]!);
      if (from === at && !put.length) throw new Error("the order of the blocks changed");
      ops.push({ from, to: at, put: Fragment.from(put) });
    }
  }
  private words(a: Node, b: Node, pos: number, ops: Op[], y: Y.XmlFragment, deltas: Deltas): void {
    // What Yjs says about each text is exact. Texts can also come and go: two people may have begun the same empty paragraph.
    const kids = y.toArray() as Y.XmlText[], own = deltas.get(y) ?? [], parts: { t?: Y.XmlText; fresh?: boolean }[] = [];
    let k = 0, known = 0, gone = 0, old = 0, now = 0;
    for (const d of own) if (d.retain) for (const end = k + d.retain; k < end; k++) parts.push({ t: kids[k]! }); else if (d.insert) for (const end = k + d.insert.length; k < end; k++) parts.push({ t: kids[k]!, fresh: true }); else if (d.delete) { parts.push({}); gone++; }
    for (; k < kids.length; k++) parts.push({ t: kids[k]! });
    for (const { t, fresh } of parts) if (t && !fresh) known += plain(t).length + (deltas.get(t) ?? []).reduce((n, d) => n + (d.delete ?? 0) - (d.insert?.length ?? 0), 0);
    if (gone <= 1) { // how long a text was that is gone is only known when it is the only one
      for (const { t, fresh } of parts) {
        if (!t) { const len = a.content.size - known; if (len) ops.push({ from: pos + old, to: pos + old + len, put: Fragment.empty }); old += len; continue; }
        const start = now, len = plain(t).length;
        if (fresh) { if (len) ops.push({ from: pos + old, to: pos + old, put: b.content.cut(now, now + len) }); now += len; continue; }
        for (const d of deltas.get(t) ?? []) {
          if (d.retain !== undefined) {
            if (d.attributes) { const drop = Object.keys(d.attributes).filter((x) => d.attributes![x] === null); ops.push({ from: pos + old, to: pos + old + d.retain, mark: { add: this.marks(d.attributes), drop } }); }
            old += d.retain; now += d.retain;
          } else if (d.delete) { ops.push({ from: pos + old, to: pos + old + d.delete, put: Fragment.empty }); old += d.delete; }
          else if (d.insert) { ops.push({ from: pos + old, to: pos + old, put: b.content.cut(now, now + d.insert.length) }); now += d.insert.length; }
        }
        old += start + len - now; now = start + len;
      }
      return;
    }
    const s = a.content.findDiffStart(b.content);
    if (s === null) return;
    const e = a.content.findDiffEnd(b.content as Fragment)!, over = Math.max(0, s - Math.min(e.a, e.b));
    ops.push({ from: pos + s, to: pos + e.a + over, put: b.content.cut(s, e.b + over) });
  }
  /** The editor made its own objects while applying the steps; from now on those stand for the blocks. */
  private settled(meant: Node, real: Node): void {
    if (meant === real) return;
    const y = this.types.get(meant);
    if (y) this.link(y, real);
    if (!meant.isTextblock) meant.forEach((c, _, i) => this.settled(c, real.child(i)));
  }

  plugin(): Plugin {
    const key = new PluginKey<boolean>("live document");
    return new Plugin<boolean>({
      key,
      state: {
        init: () => false,
        apply: (tr, was) => ["paste", "drop", "cut"].includes(tr.getMeta("uiEvent") as string) || tr.steps.some((s) => s instanceof AddMarkStep || s instanceof RemoveMarkStep || s instanceof ReplaceAroundStep) || (Boolean(tr.getMeta("appendedTransaction")) && was),
      },
      view: (view) => {
        this.view = view;
        return {
          update: (v, prev) => {
            if (v.state.doc === prev.doc || this.nodes.get(this.root) === v.state.doc) return;
            const alone = key.getState(v.state)!;
            this.onWrite(alone);
            this.write(v.state.doc, v.state.selection.head);
            if (alone) this.onWrite(alone);
          },
          destroy: () => { this.view = null; },
        };
      },
    });
  }
}

function apply(tr: Transaction, o: Op): void {
  if (o.to === -1) { const n = o.put!.firstChild!; tr.setNodeMarkup(o.from, n.type, n.attrs, n.marks); return; }
  if (o.mark) { for (const k of o.mark.drop) { const m = tr.doc.type.schema.marks[k]; if (m) tr.removeMark(o.from, o.to, m); } for (const m of o.mark.add) tr.addMark(o.from, o.to, m); return; }
  tr.replace(o.from, o.to, new Slice(o.put!, 0, 0));
}
/** The smallest part that holds everything that differs, replaced as one. Rare: a step in between was not a valid document (a list entry beginning with a heading for a moment). */
function coarse(state: EditorState, next: Node): Transaction {
  let a = state.doc, b = next, from = 0;
  for (;;) {
    const as = a.content.content, bs = b.content.content;
    let i = 0, x = as.length, y = bs.length;
    while (i < x && i < y && as[i]!.eq(bs[i]!)) from += as[i++]!.nodeSize;
    while (x > i && y > i && as[x - 1]!.eq(bs[y - 1]!)) { x--; y--; }
    const one = as[i], other = bs[i];
    if (x - i === 1 && y - i === 1 && one!.sameMarkup(other!) && !one!.isTextblock && !one!.isAtom) { a = one!; b = other!; from++; continue; }
    return state.tr.replaceWith(from, from + as.slice(i, x).reduce((n, k) => n + k.nodeSize, 0), bs.slice(i, y));
  }
}
/** A caret stays behind the letter it stands after; a selection does not grow. */
function keepSelection(state: EditorState, tr: Transaction): void {
  const s = state.selection;
  if (!(s instanceof TextSelection)) { tr.setSelection(sameCells(s, tr)); return; }
  const at = (p: number, side: number) => tr.doc.resolve(tr.mapping.map(p, side)), a = at(s.anchor, s.empty ? -1 : s.anchor < s.head ? 1 : -1), h = s.empty ? a : at(s.head, s.head < s.anchor ? 1 : -1);
  tr.setSelection(TextSelection.between(a, h));
}
