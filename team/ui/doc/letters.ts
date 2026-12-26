// Who wrote which letters, read from the ids in the live document. Nothing about it is ever stored in the document.
import * as Y from "yjs";
import { isAiId } from "../../src/live/ai.ts";
import { info, type LiveChange } from "../../src/live/changes.ts";
import type { LiveCopy } from "../../src/live/copy.ts";

/** From (included) and to (not included), counted in letters of the text. */
export interface Stretch { text: Y.XmlText; from: number; to: number }
type Ranges = Map<number, [from: number, to: number][]>;

function rangesOf(changes: Iterable<LiveChange>): Ranges {
  const out: Ranges = new Map();
  for (const c of changes) for (const r of info(c).structs) { const l = out.get(r.client); if (l) l.push([r.clock, r.clock + r.len]); else out.set(r.client, [[r.clock, r.clock + r.len]]); }
  for (const l of out.values()) l.sort((a, b) => a[0] - b[0]);
  return out;
}
/** The parts of one item that are in the ranges. */
function* within(it: Y.Item, ranges: Ranges): Generator<[number, number]> {
  const l = ranges.get(it.id.client), end = it.id.clock + it.length;
  if (!l) return;
  let lo = 0, hi = l.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (l[m]![1] > it.id.clock) hi = m; else lo = m + 1; }
  for (; lo < l.length && l[lo]![0] < end; lo++) yield [Math.max(l[lo]![0], it.id.clock) - it.id.clock, Math.min(l[lo]![1], end) - it.id.clock];
}
function* itemsIn(doc: Y.Doc, ranges: Ranges): Generator<Y.Item> {
  for (const [client, l] of ranges) {
    const structs = doc.store.clients.get(client) ?? [], known = Y.getState(doc.store, client);
    let done = 0;
    for (const [from, to] of l) if (from < known) for (let i = Math.max(done, Y.findIndexSS(structs, from)); i < structs.length && structs[i]!.id.clock < to; i++) { done = i + 1; const s = structs[i]!; if (s instanceof Y.Item && !s.deleted) yield s; }
  }
}
/** The visible letters these changes put there, in the order of each text. */
export function lettersBy(doc: Y.Doc, changes: Iterable<LiveChange>): Stretch[] {
  const ranges = rangesOf(changes), texts = new Set<Y.XmlText>(), out: Stretch[] = [];
  for (const it of itemsIn(doc, ranges)) if (it.content instanceof Y.ContentString && it.parent instanceof Y.XmlText) texts.add(it.parent);
  for (const text of texts) {
    let at = 0;
    for (let it = text._start; it; it = it.right) {
      if (it.deleted || !it.countable) continue;
      for (const [a, b] of within(it, ranges)) { const last = out[out.length - 1]; if (last?.text === text && last.to === at + a) last.to = at + b; else out.push({ text, from: at + a, to: at + b }); }
      at += it.length;
    }
  }
  return out;
}

export interface Answer { step: string; by: string; changes: LiveChange[]; ids: string[]; gone: boolean }
/** Every answer of an AI in this document, whoever asked. `gone`: undone or refused. */
export function answersIn(copy: LiveCopy): Answer[] {
  const by = new Map<string, Answer>(), out = copy.withoutEffect();
  for (const c of copy.log.values()) {
    if (c.undo || !c.step) continue;
    const first = info(c).structs[0];
    if (first && !isAiId(first.client)) continue;
    const key = `${c.author} ${c.step}`, a = by.get(key);
    if (a) { a.changes.push(c); a.ids.push(c.id); a.gone &&= out.has(c.id); }
    else if (first) by.set(key, { step: c.step, by: c.author, changes: [c], ids: [c.id], gone: out.has(c.id) });
  }
  return [...by.values()];
}

/** Letters a person typed right behind letters of these changes: they stay when the changes are taken back. */
export function typedInside(copy: LiveCopy, changes: LiveChange[]): { by: string; stretches: Stretch[] }[] {
  const ranges = rangesOf(changes), own = new Set(changes.map((c) => c.id)), by = new Map<string, LiveChange[]>();
  const inside = (id: Y.ID | null) => id !== null && (ranges.get(id.client)?.some(([a, b]) => id.clock >= a && id.clock < b) ?? false);
  for (const c of copy.log.values()) {
    if (c.undo || own.has(c.id)) continue;
    const { structs } = info(c);
    if (!structs.length || isAiId(structs[0]!.client)) continue;
    for (const it of itemsIn(copy.doc, rangesOf([c]))) if (it.content instanceof Y.ContentString && inside(it.origin)) { const l = by.get(c.author); if (l) l.push(c); else by.set(c.author, [c]); break; }
  }
  return [...by].map(([who, l]) => ({ by: who, stretches: lettersBy(copy.doc, l) })).filter((x) => x.stretches.length > 0);
}

/**
 * Can one of these have hidden someone's words? Yes when it takes away a paragraph (or list, or cell), or writes in one that is
 * gone. LiveCopy.hidden() then says which words; asking it after every letter would cost a rebuild of the document each time.
 */
export function mayHide(copy: LiveCopy, changes: Iterable<LiveChange>): boolean {
  const all = copy.everything().store, now = copy.doc.store;
  for (const c of changes) {
    if (c.undo) return true;
    const { ds, structs } = info(c);
    for (const [client, dels] of ds.clients) for (const d of dels) {
      const l = all.clients.get(client) ?? [];
      for (let i = d.clock < Y.getState(all, client) ? Y.findIndexSS(l, d.clock) : l.length; i < l.length && l[i]!.id.clock < d.clock + d.len; i++) { const s = l[i]!; if (s instanceof Y.Item && s.content instanceof Y.ContentType) return true; }
    }
    for (const r of structs) {
      const l = now.clients.get(r.client);
      if (!l || r.clock >= Y.getState(now, r.client)) continue;
      const s = l[Y.findIndexSS(l, r.clock)]!;
      if (s instanceof Y.GC || (s instanceof Y.Item && (s.parent as Y.AbstractType<any>)._item?.deleted)) return true;
    }
  }
  return false;
}

/** Two people wrote in one sentence without having seen each other. All words were kept. */
/** `said`: the entry of DocSource.meetings it comes from. */
export interface Meeting { said: object; mine: LiveChange[]; theirs: LiveChange[]; who: string }
export interface OddPlace { meeting: Meeting; text: Y.XmlText; from: number; to: number; mine: string; theirs: string; letters: { mine: [number, number][]; theirs: [number, number][] } }
const END = /[.!?।\u2028]\s*/g;

/** Where that can be read now. Gone as soon as one side's words are gone from the sentence. */
export function oddPlaces(doc: Y.Doc, meetings: Iterable<Meeting>): OddPlace[] {
  const out: OddPlace[] = [];
  for (const meeting of meetings) {
    const a = lettersBy(doc, meeting.mine), b = lettersBy(doc, meeting.theirs);
    for (const text of new Set(a.map((s) => s.text))) {
      const mine = a.filter((s) => s.text === text), theirs = b.filter((s) => s.text === text);
      if (!theirs.length) continue;
      const words = (text.toDelta() as { insert: string }[]).map((d) => d.insert).join(""), ends = [0, ...[...words.matchAll(END)].map((m) => m.index + m[0].length), words.length];
      for (let i = 0; i + 1 < ends.length; i++) {
        const from = ends[i]!, to = ends[i + 1]!, cut = (l: Stretch[]) => l.filter((s) => s.from < to && s.to > from).map((s): [number, number] => [Math.max(s.from, from), Math.min(s.to, to)]);
        const m = cut(mine), t = cut(theirs);
        if (!m.length || !t.length) continue;
        const without = (l: [number, number][]) => { let s = "", at = from; for (const [x, y] of l) { s += words.slice(at, x); at = y; } return (s + words.slice(at, to)).trim(); };
        out.push({ meeting, text, from, to: from + words.slice(from, to).trimEnd().length, mine: without(t), theirs: without(m), letters: { mine: m, theirs: t } });
      }
    }
  }
  return out;
}
