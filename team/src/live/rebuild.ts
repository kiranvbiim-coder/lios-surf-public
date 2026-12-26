// The state of a document as a pure function of (set of changes, set of refused change ids).
// "Refused" below also covers a change its author took back (undo). A refused change stays in the structure so nothing that points at it breaks; what it inserted is deleted and what it deleted is not.
import * as Y from "yjs";
import { DEPTH_MAX, deviceOf, info, orderChanges, ready, take, withoutEffect, type LiveChange, type Ordered } from "./changes.ts";

type AnyType = Y.AbstractType<any>;
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;

/**
 * Accepted work that nobody accepted has taken away, but that cannot be seen. For a screen: `change` gives who and its number,
 * `text` the words (or the value as JSON), `path` where they were, `why` and `because` what hid them.
 */
export interface HiddenText {
  change: string;
  text: string;
  what: "text" | "value";
  /** `clash`: two sessions used the same Yjs client id, and only one of them can stand. `tie`: two people filled one map key at the same moment and this value lost. `unproven`: a value from a computer the team has not confirmed, on a key others use. The others: it sits in a container that is not shown. */
  why: "clash" | "unproven" | "tie" | "refused_container" | "deleted_container" | "replaced_container";
  /** The change that made the refused container, deleted it, or whose value (or, in a clash, whose id) stands instead. */
  because: string;
  /** Root name, then map keys; a list entry or paragraph is `@client:clock` (its Yjs id). */
  path: string[];
  /** Yjs id of the first character: names this piece for "already dealt with". */
  client: number;
  clock: number;
}

/** Guards that tests switch off to prove they are needed. Never set outside tests. */
export type Guard = "keep_structure" | "ignore_refused_deletes" | "hide_refused_inserts" | "map_restore" | "adopt" | "report";

export interface RebuildOptions {
  roots?: Roots;
  gc?: boolean;
  off?: Guard;
  /**
   * Changes of computers the team has not confirmed (core: `unproven`). They may add their own new words and nothing else: what they
   * delete of others, their format marks, their undo, and their values on a key someone else has used have no effect for now.
   */
  unproven?: ReadonlySet<string>;
}

export interface Rebuilt {
  doc: Y.Doc;
  hidden: HiddenText[];
  waiting: string[];
  /** Changes that could not enter the document because their Yjs client id is another computer's. Their words are in `hidden`. */
  clashes: string[];
  /** Map keys (`keyOf`) whose history was changed: it held a refused value, or ended in one that nobody ever saw. */
  mended: Set<string>;
}

export type RootKind = "text" | "map" | "array" | "xml";
export type Roots = Readonly<Record<string, RootKind>>;
export const rootOf = (doc: Y.Doc, name: string, kind: RootKind): AnyType => (kind === "text" ? doc.getText(name) : kind === "map" ? doc.getMap(name) : kind === "array" ? doc.getArray(name) : doc.getXmlFragment(name));
/** Yjs knows what a part of the document's own is only when it is told. */
const named = (doc: Y.Doc, roots: Roots | undefined): Y.Doc => { for (const [name, kind] of Object.entries(roots ?? {})) rootOf(doc, name, kind); return doc; };
/**
 * The one rule for what may stand where: letters and marks in a text, paragraphs and texts in the document and in each other, on a key anything. Yjs
 * takes everything everywhere, and what is not shown but counted moves all that stands behind it by one place. What stands wrong is not there: `visit`
 * leaves it out for everybody alike, and what comes in later is asked here first.
 */
export function stands(parent: AnyType, it: Y.Item): boolean {
  if (it.parentSub !== null || parent instanceof Y.Text) return true; if (parent instanceof Y.Map) return false; const c = it.content;
  return parent instanceof Y.XmlFragment ? c instanceof Y.ContentType : !(parent instanceof Y.Array) || !(c instanceof Y.ContentString || c instanceof Y.ContentFormat);
}
/** Yjs tidies format marks on its own when remote marks arrive; that would be an unsigned local edit, so it is switched off. */
export function quietDoc(opts: ConstructorParameters<typeof Y.Doc>[0]): Y.Doc {
  const doc = new Y.Doc(opts);
  doc.on("afterTransaction", (tr: Y.Transaction) => { tr._needFormattingCleanup = false; });
  return doc;
}

export function typeId(type: AnyType): string {
  return type._item ? `${type._item.id.client}:${type._item.id.clock}` : `root:${Y.findRootTypeKey(type)}`;
}
export function keyOf(type: AnyType, key: string): string { return `${typeId(type)}/${key}`; }

/** Every change applied, whatever was ruled, with all content kept. Which of it is visible is decided by `settle`. */
export interface Structure { full: Y.Doc; o: Ordered; /** left out: they put something deeper inside than a document may go */ deep: string[] }
export function structureOf(changes: Iterable<LiveChange>, roots?: Roots): Structure {
  const all = [...changes], first = built(all, roots); if (!first.deep.length) return first;
  const out = new Set(first.deep), s = built(all.filter((c) => !out.has(c.id)), roots);
  s.deep = first.deep; s.o.clashes.push(...all.filter((c) => out.has(c.id))); return s;
}
function built(all: LiveChange[], roots: Roots | undefined): Structure {
  const s: Structure = { full: named(quietDoc({ gc: false }), roots), o: orderChanges(all), deep: [] }, state = new Map<number, number>();
  s.full.transact(() => { for (const c of s.o.order) {
    if (s.deep.length && !ready(c, state)) continue; // it builds on one that is left out: found again as waiting
    Y.applyUpdate(s.full, c.update); if (tooDeep(s.full, c)) { s.deep.push(c.id); continue; }
    for (const r of info(c).structs) state.set(r.client, r.clock + r.len);
  } });
  return s;
}
/** Adds changes that fit, in an order in which they can be applied. False: one of them goes too deep, and the structure is spoilt. */
export function extend(s: Structure, changes: LiveChange[]): boolean {
  let fine = true;
  s.full.transact(() => {
    for (const c of changes) { take(c, s.o.state, s.o.owned); s.o.order.push(c); Y.applyUpdate(s.full, c.update); if (tooDeep(s.full, c)) { fine = false; return; } }
  });
  return fine;
}
/** Many small changes can nest as deep as one large one. Asked right after each is in, so nothing ever walks deeper than twice the limit. */
export function tooDeep(doc: Y.Doc, c: LiveChange): boolean {
  for (const s of itemsOf(doc, c)) if (s.content instanceof Y.ContentType) { let n = 0; for (let t = s.parent as AnyType | null; t?._item; t = t._item.parent as AnyType | null) if (++n > DEPTH_MAX) return true; }
  return false;
}
/** Did it put something where it may not stand? */
export function misplaced(doc: Y.Doc, c: LiveChange): boolean { for (const s of itemsOf(doc, c)) if (!s.deleted && s.parent instanceof Y.AbstractType && !stands(s.parent, s)) return true; return false; }
function* itemsOf(doc: Y.Doc, c: LiveChange): Generator<Y.Item> {
  for (const r of info(c).structs) {
    const l = doc.store.clients.get(r.client); if (!l || r.clock >= Y.getState(doc.store, r.client)) continue;
    for (let i = Y.findIndexSS(l, r.clock); i < l.length && l[i]!.id.clock < r.clock + r.len; i++) { const s = l[i]!; if (s instanceof Y.Item) yield s; }
  }
}

/** The change that inserted the item with this id. */
export function makerOf(owned: Ordered["owned"], id: Y.ID): LiveChange {
  const list = owned.get(id.client)!;
  let lo = 0, hi = list.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid]!.clock <= id.clock) lo = mid; else hi = mid - 1; }
  return list[lo]!.change;
}

export function rebuild(changes: Iterable<LiveChange>, refused: ReadonlySet<string>, opts: RebuildOptions = {}): Rebuilt {
  const all = new Map<string, LiveChange>();
  for (const c of changes) all.set(c.id, c);
  const out = withoutEffect(all.values(), (id) => all.get(id), refused, opts.unproven);
  if (opts.off === "keep_structure") for (const id of out) all.delete(id);
  return visible(structureOf(all.values(), opts.roots), out, opts);
}

/** The document people see, given the changes that have no effect. Leaves the structure as it was. */
export function visible({ full, o }: Structure, refused: ReadonlySet<string>, opts: RebuildOptions = {}): Rebuilt {
  const { off } = opts, unproven = opts.unproven?.size ? opts.unproven : null;
  const accepted = Y.mergeDeleteSets(o.order.filter((c) => off === "ignore_refused_deletes" || !refused.has(c.id)).map((c) => (unproven?.has(c.id) ? ofItsOwn(info(c).ds, deviceOf(c), o) : info(c).ds)));
  const unseen = Y.mergeDeleteSets(o.order.map((c) => info(c).unseen));
  const insertsOf = (which: ReadonlySet<string>) => {
    const out = Y.createDeleteSet();
    for (const [client, list] of o.owned) { const l = list.filter((r) => which.has(r.change.id)); if (l.length) out.clients.set(client, l); }
    return out;
  };
  const refusedInserts = insertsOf(refused);

  const byConfirmed = unproven && Y.mergeDeleteSets(o.order.filter((c) => !refused.has(c.id) && !unproven.has(c.id)).map((c) => info(c).ds));

  const hidden: HiddenText[] = [];
  const mended = new Set<string>();
  let bytes: Uint8Array | undefined;
  full.transact((tr) => {
    // Split first at every edge, then collect: afterwards each item is wholly in or out of each set.
    const sets = [accepted, refusedInserts, unseen];
    for (const ds of byConfirmed ? [...sets, byConfirmed, insertsOf(unproven!)] : sets) Y.iterateDeletedStructs(tr, ds, () => {});
    const itemsOf = (ds: DeleteSet) => {
      const items = new Set<Y.Item>();
      Y.iterateDeletedStructs(tr, ds, (s) => { if (s instanceof Y.Item) items.add(s); });
      return items;
    };
    const [deleted, refusedItems, unseenItems] = sets.map(itemsOf) as [Set<Y.Item>, Set<Y.Item>, Set<Y.Item>];
    bytes = settle(tr, full, deleted, refusedItems, unseenItems, o, refused, hidden, mended, off, byConfirmed && { has: (id) => unproven!.has(id), sure: itemsOf(byConfirmed) });
  });

  if (off !== "report") for (const c of o.clashes) if (!refused.has(c.id)) clashing(o, c, hidden);

  const doc = named(quietDoc({ gc: opts.gc ?? true }), opts.roots);
  Y.applyUpdate(doc, bytes!, "rebuild");
  if (doc.store.pendingStructs || doc.store.pendingDs) throw new Error("the rebuilt document does not fit together");
  return { doc, hidden: joined(hidden), waiting: o.waiting.map((c) => c.id), clashes: o.clashes.map((c) => c.id), mended };
}

/** `sure`: what confirmed computers deleted. */
interface Unproven { has(id: string): boolean; sure: ReadonlySet<Y.Item> }

/** Decides for every item of `full` whether it is visible, mends map keys, and returns the result as an ordinary Yjs update. `full` keeps its shape; only its deleted marks change. */
function settle(tr: Y.Transaction, full: Y.Doc, deleted: Set<Y.Item>, refusedItems: Set<Y.Item>, unseenItems: Set<Y.Item>, o: Ordered, refused: ReadonlySet<string>, hidden: HiddenText[], mended: Set<string>, off: Guard | undefined, unproven: Unproven | null): Uint8Array {
  type Lost = { why: HiddenText["why"]; because: string };
  const { owned } = o;
  const isRefused = (it: Y.Item) => off !== "hide_refused_inserts" && refusedItems.has(it);
  const neverSeen = (it: Y.Item) => unseenItems.has(it);
  const typeIn = (it: Y.Item): AnyType | null => (it.content instanceof Y.ContentType ? it.content.type : null);

  const byUnproven = (it: Y.Item) => unproven !== null && unproven.has(makerOf(owned, it.id).id);
  const deviceAt = (it: Y.Item) => deviceOf(makerOf(owned, it.id));

  // Did an accepted change ever leave something in this container (typed and removed in one change is nothing)? `whose`: only
  // what that computer left; null: only what confirmed computers left.
  const filledMemo = new Map<string | null, Map<AnyType, boolean>>();
  const filled = (type: AnyType | null, whose: string | null): boolean => {
    if (!type || off === "adopt") return false;
    let memo = filledMemo.get(whose);
    if (!memo) filledMemo.set(whose, memo = new Map());
    const known = memo.get(type);
    if (known !== undefined) return known;
    const counts = (it: Y.Item) => it.countable && stands(type, it) && !neverSeen(it) && !refusedItems.has(it) && (whose === null ? !byUnproven(it) : deviceAt(it) === whose);
    const holds = (it: Y.Item) => counts(it) || (!neverSeen(it) && filled(typeIn(it), whose));
    let yes = false;
    for (let it = type._start; it && !yes; it = it.right) yes = holds(it);
    if (!yes) for (const last of type._map.values()) for (let it: Y.Item | null = last; it && !yes; it = it.left) yes = holds(it);
    memo.set(type, yes);
    return yes;
  };
  /** A refused container stays when it is filled. An unconfirmed computer's words are a reason only for its own container. */
  const wanted = (type: AnyType | null): boolean => filled(type, null) || (type !== null && unproven !== null && type._item !== null && filled(type, deviceAt(type._item)));
  // An unconfirmed computer cannot take away its own container either once confirmed people wrote in it.
  if (unproven) for (const it of deleted) if (!unproven.sure.has(it) && filled(typeIn(it), null)) deleted.delete(it);

  const deleterOf = (it: Y.Item): string => {
    let found = "";
    for (const c of o.order) if (!refused.has(c.id) && (!found || c.id < found) && (!unproven?.has(c.id) || deviceOf(c) === deviceAt(it)) && Y.isDeleted(info(c).ds, it.id)) found = c.id;
    return found;
  };
  const refusedIn = (it: Y.Item): Lost => ({ why: "refused_container", because: makerOf(owned, it.id).id });
  const deletedBy = (it: Y.Item): Lost => ({ why: "deleted_container", because: deleterOf(it) });
  /** Accepted, seen by its author, and not taken away by anyone accepted. */
  const standing = (it: Y.Item) => it.countable && !neverSeen(it) && !deleted.has(it) && !refusedItems.has(it);
  const report = (it: Y.Item, lost: Lost, path: string[], what: HiddenText["what"]) => {
    if (off === "report") return;
    // Yjs joins what one client inserted in a row, also across changes: every piece goes under the change that made it.
    const c = it.content, end = it.id.clock + it.length;
    for (const r of owned.get(it.id.client)!) {
      const from = Math.max(r.clock, it.id.clock), to = Math.min(r.clock + r.len, end);
      if (from >= to) continue;
      const parts = c instanceof Y.ContentString ? [c.str.slice(from - it.id.clock, to - it.id.clock)] : c.getContent().slice(from - it.id.clock, to - it.id.clock).map((v) => JSON.stringify(v) ?? "undefined");
      parts.forEach((text, i) => hidden.push({ change: r.change.id, text, what, ...lost, path, client: it.id.client, clock: from + i }));
    }
  };

  /** Yjs may have joined neighbouring values; cut them where another value points. Both halves keep their standing. */
  const cutAfter = (id: Y.ID) => {
    const it = Y.getItem(full.store, id), len = it.length;
    Y.getItemCleanEnd(tr, full.store, id);
    if (it.length !== len) for (const set of [deleted, refusedItems, unseenItems]) if (set.has(it)) set.add(it.right!);
  };
  const replaceByGc: Y.Item[] = [];
  const relinked: [Y.Item, Y.ID | null, Y.ID | null][] = [];
  const visit = (type: AnyType, path: string[], lost: Lost | null) => {
    for (let it = type._start; it; it = it.right) {
      if (it.content instanceof Y.ContentFormat && byUnproven(it)) refusedItems.add(it);
      const keep = stands(type, it) && !neverSeen(it) && !deleted.has(it) && (!isRefused(it) || wanted(typeIn(it)));
      it.deleted = lost !== null || !keep;
      const inner = typeIn(it);
      if (inner) visit(inner, [...path, `@${it.id.client}:${it.id.clock}`], lost ?? (keep ? null : deleted.has(it) ? deletedBy(it) : refusedIn(it)));
      else if (lost && standing(it) && stands(type, it)) report(it, lost, path, "text");
    }
    for (const [key, last] of type._map) {
      for (let it: Y.Item | null = last; it; it = it.left) if (it.origin) cutAfter(it.origin);
      // One value per item: each may have to be shown or reported on its own.
      for (let it: Y.Item | null = type._map.get(key)!; it; it = it.left) if (!deleted.has(it)) while (it.length > 1) cutAfter(Y.createID(it.id.client, it.id.clock + it.length - 2));
      const chain: Y.Item[] = [];
      for (let it: Y.Item | null = type._map.get(key)!; it; it = it.left) chain.push(it);
      // A value set and cleared inside one change was never on a screen, so it must not beat one that was.
      const out = (it: Y.Item) => isRefused(it) || neverSeen(it), doubt = unproven !== null && chain.some((it) => byUnproven(it) || isRefused(it));
      const mend = off !== "map_restore" && (doubt || chain.some(isRefused) || neverSeen(chain[0]!));
      // The newest value that counts. Were there only refused ones: the newest that accepted people filled.
      let winner = mend ? chain.find((it) => !out(it)) ?? chain.find((it) => wanted(typeIn(it))) : chain[0];
      if (doubt) {
        // First as if the unconfirmed computers had done nothing. Only if the key is empty then, theirs may show.
        const without = chain.find((it) => !byUnproven(it) && !out(it)) ?? chain.find((it) => filled(typeIn(it), null));
        if (without && !deleted.has(without) && !neverSeen(without)) winner = without;
      }
      if (mend) {
        mended.add(keyOf(type, key));
        // The key's history becomes the winner and the accepted values its author built on. All of those came before it, so
        // nothing can end up pointing forward (values from the same moment could).
        const line = new Set<Y.Item>();
        let above: Y.Item | undefined;
        for (let it = winner; it;) {
          const next = it.origin ? Y.getItem(full.store, it.origin) : undefined;
          if (it === winner || !out(it)) {
            line.add(it);
            relinked.push([it, it.origin, it.rightOrigin]);
            if (above) above.origin = it.lastId;
            it.origin = it.rightOrigin = null;
            above = it;
          }
          it = next;
        }
        for (const it of chain) if (!line.has(it)) replaceByGc.push(it);
      }
      const at = [...path, key];
      for (const it of chain) {
        const shown = it === winner && !neverSeen(it) && !deleted.has(it) && (!isRefused(it) || wanted(typeIn(it)));
        it.deleted = lost !== null || !shown;
        const inner = typeIn(it);
        if (inner) {
          visit(inner, at, lost ?? (shown ? null : isRefused(it) ? refusedIn(it) : it === winner || !winner ? deletedBy(it) : { why: "replaced_container", because: makerOf(owned, winner.id).id }));
        } else if (standing(it)) {
          if (it !== winner) report(it, { why: byUnproven(it) ? "unproven" : "tie", because: makerOf(owned, winner!.id).id }, at, "value");
          else if (lost) report(it, lost, at, "value");
        }
      }
    }
  };
  for (const [name, type] of full.share) visit(type, [name], null);

  // A refused map value leaves the key's history. Its number stays used, so its author's later changes still fit.
  const put = (at: Y.Item, s: Y.Item | Y.GC) => { const l = full.store.clients.get(at.id.client)!; l[Y.findIndexSS(l, at.id.clock)] = s; };
  for (const it of replaceByGc) put(it, new Y.GC(it.id, it.length));
  const bytes = Y.encodeStateAsUpdate(full);
  for (const it of replaceByGc) put(it, it);
  for (const [it, origin, right] of relinked) { it.origin = origin; it.rightOrigin = right; }
  return bytes;
}

/** The part of a delete set that lies in what this computer inserted itself. */
function ofItsOwn(ds: DeleteSet, device: string, o: Ordered): DeleteSet {
  const out = Y.createDeleteSet();
  ds.clients.forEach((dels, client) => {
    const own: (typeof dels)[number][] = [];
    for (const d of dels) for (const r of o.owned.get(client) ?? []) {
      const from = Math.max(d.clock, r.clock), to = Math.min(d.clock + d.len, r.clock + r.len);
      if (from < to && deviceOf(r.change) === device) own.push({ clock: from, len: to - from } as (typeof dels)[number]);
    }
    if (own.length) out.clients.set(client, own);
  });
  return out;
}

function clashing(o: Ordered, change: LiveChange, hidden: HiddenText[]): void {
  for (const s of Y.decodeUpdate(change.update).structs) {
    if (!(s instanceof Y.Item) || !s.countable || s.content instanceof Y.ContentType || Y.isDeleted(info(change).unseen, s.id)) continue;
    const { client, clock } = s.id, text = s.content instanceof Y.ContentString ? s.content.str : null;
    const because = o.owned.get(client)?.[0]?.change.id ?? "";
    hidden.push({ change: change.id, text: text ?? JSON.stringify(s.content.getContent().at(-1)) ?? "undefined", what: text === null ? "value" : "text", why: "clash", because, path: [], client, clock });
  }
}

/** Sorted by id, with pieces of one change that were typed in one go joined again. */
function joined(pieces: HiddenText[]): HiddenText[] {
  pieces.sort((a, b) => a.client - b.client || a.clock - b.clock);
  const out: HiddenText[] = [];
  for (const p of pieces) {
    const last = out[out.length - 1];
    if (last && last.what === "text" && p.what === "text" && last.change === p.change && last.client === p.client && last.clock + last.text.length === p.clock && last.why === p.why && last.because === p.because && last.path.join("/") === p.path.join("/")) last.text += p.text;
    else out.push({ ...p });
  }
  return out;
}
