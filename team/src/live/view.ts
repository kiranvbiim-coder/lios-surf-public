// The document an editor is bound to. It shows the same content as LiveCopy.doc but is never replaced: whatever happens there
// (a colleague's typing, a refusal, an undo) arrives here as only the inserts, deletes and format changes that differ.
// Its Yjs ids mean nothing outside this computer; only LiveCopy's changes are ever sent.
import * as Y from "yjs";
import type { LiveCopy } from "./copy.ts";
import type { LiveChange } from "./changes.ts";
import { rootOf as root, typeId, type RootKind } from "./rebuild.ts";
export type { RootKind };

type AnyType = Y.AbstractType<any>;
interface Run { client: number; clock: number; len: number; text: string | null; marks: string; item: Y.Item }
/** `kids`: the containers directly inside, noted while they are there: Yjs empties an item as soon as it is deleted. */
interface Snap { runs: Run[]; keys: Map<string, Y.Item>; kids: AnyType[] }
interface Link { view: AnyType; real: AnyType; snap: Snap }

const MIRROR = Symbol("from LiveCopy");
const child = (it: Y.Item): AnyType | null => (it.content instanceof Y.ContentType ? it.content.type : null);
const isText = (t: AnyType): t is Y.Text => t instanceof Y.Text;

function snapOf(type: AnyType): Snap {
  const runs: Run[] = [], keys = new Map<string, Y.Item>(), marks = new Map<string, unknown>();
  let now = "{}";
  for (let it = type._start; it; it = it.right) {
    if (it.deleted) continue;
    const c = it.content;
    if (c instanceof Y.ContentFormat) {
      if (c.value === null) marks.delete(c.key); else marks.set(c.key, c.value);
      now = JSON.stringify(Object.fromEntries([...marks].sort(([a], [b]) => (a < b ? -1 : 1))));
    } else if (it.countable) runs.push({ client: it.id.client, clock: it.id.clock, len: it.length, text: c instanceof Y.ContentString ? c.str : null, marks: now, item: it });
  }
  if (type instanceof Y.Map || "setAttribute" in type) type._map.forEach((it, key) => { if (!it.deleted) keys.set(key, it); });
  return { runs, keys, kids: [...runs.map((r) => child(r.item)), ...[...keys].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, it]) => child(it))].filter((t) => t !== null) };
}

/** For each client the ids in these runs, so one can ask how long an id and its followers are in or out. */
class Ids {
  private readonly by = new Map<number, [from: number, to: number][]>();
  constructor(runs: Run[]) {
    for (const r of runs) { const l = this.by.get(r.client); if (l) l.push([r.clock, r.clock + r.len]); else this.by.set(r.client, [[r.clock, r.clock + r.len]]); }
    for (const l of this.by.values()) l.sort((a, b) => a[0] - b[0]);
  }
  /** 0 when the id is in; otherwise how many ids from here on are out. */
  missing(client: number, clock: number): number {
    const l = this.by.get(client) ?? [];
    let lo = 0, hi = l.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (l[mid]![1] > clock) hi = mid; else lo = mid + 1; }
    const r = l[lo];
    return !r ? Infinity : r[0] <= clock ? 0 : r[0] - clock;
  }
}

type Step = { keep: number; from: Run | null; to: Run } | { drop: number } | { add: number; run: Run; at: number };

/** Both lists are parts of one fixed order, so ids alone say what stayed, went and came. */
function steps(before: Run[], after: Run[]): Step[] {
  const out: Step[] = [];
  let i = 0, j = 0, di = 0, dj = 0, end = 0, inBefore: Ids | undefined, inAfter: Ids | undefined;
  const sets = () => { // only the middle: most edits leave almost everything before and after them as it was
    const same = (a: Run, b: Run) => a.client === b.client && a.clock === b.clock && a.len === b.len;
    while (end < before.length - i - 1 && end < after.length - j - 1 && same(before[before.length - 1 - end]!, after[after.length - 1 - end]!)) end++;
    inBefore = new Ids(before.slice(i, before.length - end)); inAfter = new Ids(after.slice(j, after.length - end));
  };
  while (i < before.length || j < after.length) {
    const a = before[i], b = after[j];
    let n: number;
    if (a && b && a.client === b.client && a.clock + di === b.clock + dj) {
      n = Math.min(a.len - di, b.len - dj);
      out.push({ keep: n, from: a, to: b });
      di += n; dj += n;
    } else if (!inBefore || !inAfter) { sets(); continue; }
    else if (a && i < before.length - end && (n = Math.min(a.len - di, inAfter.missing(a.client, a.clock + di))) > 0) { out.push({ drop: n }); di += n; }
    else if (b && j < after.length - end && (n = Math.min(b.len - dj, inBefore.missing(b.client, b.clock + dj))) > 0) { out.push({ add: n, run: b, at: dj }); dj += n; }
    else throw new Error("the order of the document changed");
    if (a && di === a.len) { i++; di = 0; }
    if (b && dj === b.len) { j++; dj = 0; }
  }
  return out;
}

function changedMarks(from: string, to: string): Record<string, unknown> {
  const a = JSON.parse(from) as Record<string, unknown>, b = JSON.parse(to) as Record<string, unknown>, out: Record<string, unknown> = {};
  for (const k of Object.keys(a)) if (!(k in b)) out[k] = null;
  for (const [k, v] of Object.entries(b)) if (JSON.stringify(a[k]) !== JSON.stringify(v)) out[k] = v;
  return out;
}

function emptyLike(t: AnyType): AnyType {
  if (t instanceof Y.XmlElement) return new Y.XmlElement(t.nodeName);
  if (t instanceof Y.XmlText) return new Y.XmlText();
  if (t instanceof Y.XmlFragment) return new Y.XmlFragment();
  if (t instanceof Y.Text) return new Y.Text();
  if (t instanceof Y.Array) return new Y.Array();
  if (t instanceof Y.Map) return new Y.Map();
  throw new Error("this kind of content is not supported in a view");
}
/** A key where this LiOS keeps none, such as on the document itself: a later one may write it. It stays in the copy and is not shown. */
const hasKeys = (t: AnyType): t is Y.XmlElement => "setAttribute" in t;
const setKey = (t: AnyType, key: string, v: unknown) => { if (t instanceof Y.Map) t.set(key, v); else if (hasKeys(t)) t.setAttribute(key, v as string); };
const dropKey = (t: AnyType, key: string) => { if (t instanceof Y.Map) t.delete(key); else if (hasKeys(t)) t.removeAttribute(key); };

interface Edit { target: AnyType; delta: any[]; keys: Map<string, { value: unknown } | null> }

export class LiveView {
  readonly doc: Y.Doc;
  /** Set while something else than the person's own typing is written into `doc`: the client id it goes under. */
  as: number | undefined;
  /**
   * Set when an editor changed the document while a colleague's change was being written into it. That is no typing: editors delete
   * parts they do not know. It is not passed on, nothing more is, and the screen must say that this version cannot show the
   * document. An editor that repairs at the moment it is bound cannot be told from typing: check the document before binding.
   */
  stopped = false;
  onStopped: (() => void) | null = null;
  private writing = false;
  /** Told after the person typed. */
  onTyped: (() => void) | null = null;
  /** How many inserts, deletes, format changes and key changes the editor was given. */
  given = 0;
  private readonly links = new Map<string, Link>(); // by the real type's id
  private readonly idOfView = new WeakMap<AnyType, string>();
  private edits: Edit[] = [];
  private passing = false;

  /**
   * Any transaction on `doc` that does not come from here is the person's typing and goes into the copy at once.
   * `onto`: write what changes in the copy into this document instead, as if typed there. It must read the same now.
   */
  constructor(readonly copy: LiveCopy, private readonly roots: Readonly<Record<string, RootKind>>, private readonly onto?: Y.Doc) {
    this.doc = onto ?? new Y.Doc();
    const each = (fn: (view: AnyType, real: AnyType) => void) => { for (const [name, kind] of Object.entries(roots)) fn(root(this.doc, name, kind), root(copy.doc, name, kind)); };
    if (onto) each((v, r) => this.pair(v, r));
    else {
      this.doc.transact(() => each((v, r) => this.fill(v, r)), MIRROR);
      each((v) => v.observeDeep((events, tr) => { if (tr.origin !== MIRROR) for (const e of events) { const x = read(e); if (x.delta.some((d) => !d.retain || d.attributes) || x.keys.size) this.edits.push(x); } })); // Yjs also tidies format marks: nothing to see
      this.doc.on("afterTransaction", () => this.pass());
    }
    copy.onChanged = (types) => { if (!this.passing) this.follow(types); };
  }

  /** One edit on `doc` as one closed change. */
  edit(id: string, fn: (doc: Y.Doc) => void): LiveChange | null {
    this.doc.transact(() => fn(this.doc));
    return this.copy.close((update) => [{ id, update }])[0] ?? null;
  }

  private pass(): void {
    const edits = this.edits;
    if (!edits.length) return;
    this.edits = [];
    if (this.stopped || this.writing) { if (!this.stopped) { this.stopped = true; this.onStopped?.(); } return; }
    const links = edits.map((e) => this.links.get(this.idOfView.get(e.target)!)!);
    this.passing = true;
    try {
      this.copy.type(() => edits.forEach((e, i) => {
        const { real } = links[i]!;
        if (e.delta.length) {
          if (isText(real)) real.applyDelta(e.delta);
          else {
            let at = 0;
            for (const d of e.delta) {
              if (d.retain) at += d.retain;
              else if (d.delete) (real as Y.Array<any>).delete(at, d.delete);
              else { const l = d.insert.map(copied); (real as Y.Array<any>).insert(at, l); at += l.length; }
            }
          }
        }
        for (const [key, now] of e.keys) if (now) setKey(real, key, copied(now.value)); else dropKey(real, key);
      }), this.as);
    } finally { this.passing = false; }
    for (const l of links) if (!l.real._item?.deleted) this.pair(l.view, l.real);
    this.onTyped?.();
  }

  /** The real type's id behind a type of `doc`. */
  realId(view: AnyType): string | undefined { return this.idOfView.get(view); }

  private follow(types: ReadonlySet<AnyType> | null): void {
    if (this.stopped) return;
    this.writing = !this.onto;
    try { this.write(types); } finally { this.writing = false; }
  }
  private write(types: ReadonlySet<AnyType> | null): void {
    this.doc.transact(() => {
      if (types === null) for (const [name, kind] of Object.entries(this.roots)) this.sync(root(this.copy.doc, name, kind), true);
      else for (const t of types) if (this.links.has(typeId(t)) && !t._item?.deleted) this.sync(t, false);
    }, this.onto ? null : MIRROR);
  }

  private fill(view: AnyType, real: AnyType): void {
    this.idOfView.set(view, typeId(real));
    this.links.set(typeId(real), { view, real, snap: { runs: [], keys: new Map(), kids: [] } });
    this.sync(real, true);
  }

  /** Brings one container of the view up to date; `deep`: also those inside that stayed. */
  private sync(real: AnyType, deep: boolean): void {
    const link = this.links.get(typeId(real))!, { view, snap: before } = link, after = snapOf(real);
    link.real = real; link.snap = after; this.leave(before, after);
    const delta: object[] = [], born: [AnyType, AnyType][] = [];
    const made = (it: Y.Item, from: number, n: number): unknown[] => {
      const inner = child(it);
      if (!inner) return it.content.getContent().slice(from, from + n).map((v) => (v === undefined || (isText(view) && (v === null || typeof v !== "object")) ? {} : v)); // no letter, and nothing Yjs would take as one: something unknown stands here
      const v = emptyLike(inner);
      born.push([v, inner]);
      return [v];
    };
    let at = 0, gone = 0, come: unknown[] = [];
    // Neighbours in one go: Yjs looks for each place from the beginning, and a long document would be walked through once for every paragraph.
    const flush = () => { const list = view as Y.Array<any>; if (gone) list.delete(at, gone); if (come.length) { list.insert(at, come); at += come.length; } gone = 0; come = []; };
    for (const s of steps(before.runs, after.runs)) {
      if ("keep" in s) {
        flush();
        const attributes = s.from!.marks === s.to.marks ? {} : changedMarks(s.from!.marks, s.to.marks), changed = Object.keys(attributes).length > 0;
        if (changed) this.given++;
        const last = delta[delta.length - 1] as { retain?: number; attributes?: object } | undefined;
        if (!changed && last?.retain && !last.attributes) last.retain += s.keep;
        else delta.push(changed ? { retain: s.keep, attributes } : { retain: s.keep });
        const inner = child(s.to.item);
        if (inner && deep) this.sync(inner, true);
        at += s.keep;
      } else if ("drop" in s) {
        this.given++;
        if (isText(view)) delta.push({ delete: s.drop }); else { if (come.length) flush(); gone += s.drop; }
      } else {
        this.given++;
        const attributes = JSON.parse(s.run.marks) as object;
        if (s.run.text !== null) delta.push({ insert: s.run.text.slice(s.at, s.at + s.add), attributes });
        else if (isText(view)) delta.push(...made(s.run.item, s.at, s.add).map((insert) => ({ insert, attributes })));
        else come.push(...made(s.run.item, s.at, s.add));
      }
    }
    flush();
    if (isText(view) && delta.some((d) => !("retain" in d) || "attributes" in d)) view.applyDelta(delta) /* `sanitize: false` would drop a line break at the end in Yjs 13.6.33 */;
    for (const key of before.keys.keys()) if (!after.keys.has(key)) { this.given++; dropKey(view, key); }
    for (const [key, it] of after.keys) {
      const old = before.keys.get(key), inner = child(it);
      if (old && Y.compareIDs(old.lastId, it.lastId)) { if (inner && deep) this.sync(inner, true); continue; }
      this.given++;
      setKey(view, key, made(it, it.length - 1, 1)[0]);
    }
    for (const [v, r] of born) this.fill(v, r);
  }

  /** Writes everything anew, after something went wrong half way: what stands here now can't be trusted. */
  refill(): void {
    this.writing = true;
    try {
      this.doc.transact(() => { this.links.clear(); this.edits = []; for (const [name, kind] of Object.entries(this.roots)) { const v = root(this.doc, name, kind); if (v instanceof Y.Map) v.clear(); else if ((v as Y.Array<any>).length) (v as Y.Array<any>).delete(0, (v as Y.Array<any>).length); this.fill(v, root(this.copy.doc, name, kind)); } }, MIRROR);
    } finally { this.writing = false; }
  }

  /**
   * A container that went takes its link along. The link points into the document it was read from, and every undo or refusal makes a new
   * document: one deleted paragraph kept each of them in memory for as long as the window was open. If the container comes back, it gets a new link.
   */
  private leave(before: Snap, after: Snap): void {
    if (!before.kids.length) return;
    const stay = new Set(after.kids.map(typeId));
    for (const t of before.kids) if (!stay.has(typeId(t))) this.unlink(typeId(t));
  }
  private unlink(id: string): void { const l = this.links.get(id); if (!l) return; this.links.delete(id); for (const t of l.snap.kids) this.unlink(typeId(t)); }

  /** After an own edit both sides read the same; notes the new ids and links new containers. */
  private pair(view: AnyType, real: AnyType): void {
    const snap = snapOf(real), here = snapOf(view), id = typeId(real), was = this.links.get(id)?.snap;
    if (was) this.leave(was, snap);
    this.idOfView.set(view, id);
    this.links.set(id, { view, real, snap });
    snap.kids.forEach((r, i) => { if (!this.links.has(typeId(r))) this.pair(here.kids[i]!, r); });
  }
}

const copied = (v: unknown): unknown => (v instanceof Y.AbstractType ? v.clone() : v);
/** Yjs only answers these questions while its event is being delivered. */
function read(e: Y.YEvent<any>): Edit {
  const keys: Edit["keys"] = new Map();
  e.changes.keys.forEach((c, key) => keys.set(key, c.action === "delete" ? null : { value: (e.target as AnyType)._map.get(key)!.content.getContent().at(-1) }));
  return { target: e.target, delta: e.changes.delta as any[], keys };
}
