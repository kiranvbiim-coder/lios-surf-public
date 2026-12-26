// What one change contains, read once from its Yjs update, and the order in which a set of changes can be applied.
import * as Y from "yjs";
import { WITHDRAW_MAX_COUNTER, WITHDRAW_MAX_TARGETS } from "../contract.ts";

/** One signed change as the live slice sees it. */
export interface LiveChange {
  readonly id: string;
  /** The person who signed it; an AI change is signed by the person who asked. */
  readonly author: string;
  /** The computer that signed it; needed only to tell apart two that got the same Yjs client id. */
  readonly device?: string;
  /** Changes that are taken back together (an AI answer, a change split for its size) carry one name. */
  readonly step?: string;
  /** It went back to an earlier state, and these it left out (`overName`, src/live/host.ts). */
  readonly over?: readonly string[];
  /** One Yjs update (format V1). NOTHING when `undo` is set. */
  readonly update: Uint8Array;
  /**
   * Undo and redo: change id -> a counter. The highest counter for a change wins; odd = taken out, even = back in.
   * Counts only for changes by the same author.
   */
  readonly undo?: Readonly<Record<string, number>>;
}
export const NOTHING = new Uint8Array([0, 0]);

function wellFormed(undo: Readonly<Record<string, number>>): boolean {
  const l = Object.values(undo);
  return l.length <= WITHDRAW_MAX_TARGETS && l.every((n) => Number.isInteger(n) && n >= 1 && n <= WITHDRAW_MAX_COUNTER);
}

/** Where undo stands for every change it names. Not counted: records that are refused or badly formed, and names of someone else's changes. */
export function undoCounters(records: Iterable<LiveChange>, find: (id: string) => LiveChange | undefined, refused: ReadonlySet<string>, unproven?: ReadonlySet<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of records) {
    if (!r.undo || refused.has(r.id) || unproven?.has(r.id) || !wellFormed(r.undo)) continue;
    for (const [id, n] of Object.entries(r.undo)) {
      const target = find(id);
      if (target && !target.undo && target.author === r.author && n > (out.get(id) ?? 0)) out.set(id, n);
    }
  }
  return out;
}

/** The changes without effect: refused ones and those their author took back. */
export function withoutEffect(records: Iterable<LiveChange>, find: (id: string) => LiveChange | undefined, refused: ReadonlySet<string>, unproven?: ReadonlySet<string>): Set<string> {
  const out = new Set(refused);
  for (const [id, n] of undoCounters(records, find, refused, unproven)) if (n % 2 === 1) out.add(id);
  return out;
}

export interface Range { client: number; clock: number; len: number }
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;
export interface ChangeInfo {
  structs: Range[];
  /** Made and removed inside this same change: nobody but its author ever saw it. (Its content may still be there.) */
  unseen: DeleteSet;
  ds: DeleteSet;
  /** client -> how much of that client must be present before this change can be applied. */
  needs: Map<number, number>;
}

const cache = new WeakMap<LiveChange, ChangeInfo>();

/** Containers inside each other, in one change and in the whole document: everything that walks through a document does it by calling itself. */
export const DEPTH_MAX = 300;
/** A value anyone can put into JSON and get back: what a person's LiOS keeps on a key or in a mark. */
const plain = (v: unknown, deep = 0): boolean => v === null || v === undefined || typeof v === "string" || typeof v === "boolean" || typeof v === "number" || v instanceof Uint8Array
  || (typeof v === "object" && deep < 20 && (Array.isArray(v) ? v : Object.values(v)).every((x) => plain(x, deep + 1)));
/**
 * The one gate for what somebody else's computer sent: whatever passes here, Yjs, `rebuild` and the page can work with. It looks at the change alone,
 * so every computer says the same. It refuses only what no LiOS writes: a kind or a key that this one does not know passes, and is shown as unknown.
 */
function check(structs: (Y.Item | Y.GC | Y.Skip)[], ds: DeleteSet, bytes: number): void {
  // That what is taken away is there is asked before a change goes in (`needs`). To take away nothing needs nothing, and nobody writes it.
  for (const l of ds.clients.values()) for (const d of l) if (d.len < 1 || !Number.isSafeInteger(d.clock + d.len)) throw new Error("takes away nothing");
  let claimed = 0; const levels = new Map<number, [clock: number, level: number][]>();
  /** How deep something of this very change lies in it; what it builds on elsewhere is added when it is in the document (`tooDeep`). */
  const levelOf = (id: Y.ID): number => { const l = levels.get(id.client); if (!l || id.clock < l[0]![0]) return 0; let lo = 0, hi = l.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (l[mid]![0] <= id.clock) lo = mid; else hi = mid - 1; } return l[lo]![1]; };
  for (const s of structs) {
    if (!Number.isSafeInteger(s.id.clock + s.length) || s.length < 1) throw new Error("a part without a length");
    if (!(s instanceof Y.Item)) { claimed += s.length; continue; }
    const { content } = s, { client, clock } = s.id, before = (id: Y.ID | null) => { if (id && id.client === client && id.clock >= clock) throw new Error("a part that stands on a later one"); };
    before(s.origin); before(s.rightOrigin); if (s.parent instanceof Y.ID) before(s.parent);
    if (content instanceof Y.ContentDeleted) claimed += s.length;
    else if (content instanceof Y.ContentFormat ? !plain(content.value) : content instanceof Y.ContentDoc || (!(content instanceof Y.ContentString || content instanceof Y.ContentType) && !content.getContent().every((v) => plain(v)))) throw new Error("a value that can not be written down");
    const level = s.parent instanceof Y.ID ? levelOf(s.parent) + 1 : s.origin ? levelOf(s.origin) : s.rightOrigin ? levelOf(s.rightOrigin) : 0; if (level > DEPTH_MAX) throw new Error("too deep");
    const l = levels.get(client); if (!l) levels.set(client, [[clock, level]]); else if (l[l.length - 1]![1] !== level) l.push([clock, level]);
  }
  // Letters and values come with their bytes; what is said to be deleted comes with nothing, and could say it is a million million long.
  if (claimed > bytes) throw new Error("longer than what came");
}

export function info(change: LiveChange): ChangeInfo {
  const held = cache.get(change);
  if (held) return held;
  const { structs, ds } = Y.decodeUpdate(change.update); check(structs, ds, change.update.length);
  const needs = new Map<number, number>();
  const ranges: Range[] = [];
  const unseen = Y.createDeleteSet();
  const addUnseen = (client: number, clock: number, len: number) => { const l = unseen.clients.get(client); if (l) l.push({ clock, len }); else unseen.clients.set(client, [{ clock, len }]); };
  const own = new Map<number, { from: number; to: number }>();
  for (const s of structs) {
    if (s instanceof Y.Skip) throw new Error("a change must not skip part of its author's typing");
    const { client, clock } = s.id;
    const o = own.get(client);
    if (o && o.to !== clock) throw new Error("a change must not skip part of its author's typing");
    if (o) o.to += s.length; else own.set(client, { from: clock, to: clock + s.length });
    ranges.push({ client, clock, len: s.length });
    if (s instanceof Y.GC || (s as Y.Item).content instanceof Y.ContentDeleted) addUnseen(client, clock, s.length);
  }
  const need = (client: number, upTo: number) => {
    const o = own.get(client);
    if (o && upTo > o.from) { if (upTo > o.to) throw new Error("a change points past its own end"); return; }
    if ((needs.get(client) ?? 0) < upTo) needs.set(client, upTo);
  };
  for (const [client, o] of own) if (o.from > 0) needs.set(client, o.from);
  for (const s of structs) {
    if (!(s instanceof Y.Item)) continue;
    if (s.origin) need(s.origin.client, s.origin.clock + 1);
    if (s.rightOrigin) need(s.rightOrigin.client, s.rightOrigin.clock + 1);
    if (s.parent instanceof Y.ID) need(s.parent.client, s.parent.clock + 1);
  }
  ds.clients.forEach((dels, client) => { for (const d of dels) need(client, d.clock + d.len); });
  for (const [client, o] of own) for (const d of ds.clients.get(client) ?? []) {
    const from = Math.max(d.clock, o.from), to = Math.min(d.clock + d.len, o.to);
    if (from < to) addUnseen(client, from, to - from);
  }
  const out = { structs: ranges, unseen: Y.mergeDeleteSets([unseen]), ds, needs };
  cache.set(change, out);
  return out;
}

export function ready(change: LiveChange, state: ReadonlyMap<number, number>): boolean {
  for (const [client, upTo] of info(change).needs) if ((state.get(client) ?? 0) < upTo) return false;
  return true;
}

export interface Owned extends Range { change: LiveChange }
export interface Ordered {
  order: LiveChange[];
  waiting: LiveChange[]; // something they build on has not arrived
  clashes: LiveChange[]; // under a client id that is another computer's, or numbers already used: never applied
  owned: Map<number, Owned[]>; // who inserted what, by client, ascending
  state: Map<number, number>;
}
export const deviceOf = (c: LiveChange) => c.device ?? c.author;

/** Does the change go on exactly where its own computer's typing under this id stopped? */
export function fits(change: LiveChange, state: ReadonlyMap<number, number>, owned: ReadonlyMap<number, Owned[]>): boolean {
  return info(change).structs.every((r, i, all) => {
    const before = all[i - 1], first = owned.get(r.client)?.[0];
    const from = before && before.client === r.client ? before.clock + before.len : state.get(r.client) ?? 0;
    return r.clock === from && (!first || deviceOf(first.change) === deviceOf(change));
  });
}

/** Records the change as applied. */
export function take(change: LiveChange, state: Map<number, number>, owned: Map<number, Owned[]>): void {
  for (const r of info(change).structs) {
    state.set(r.client, r.clock + r.len);
    const list = owned.get(r.client), last = list?.[list.length - 1];
    if (last?.change === change) last.len += r.len;
    else if (list) list.push({ client: r.client, clock: r.clock, len: r.len, change });
    else owned.set(r.client, [{ client: r.client, clock: r.clock, len: r.len, change }]);
  }
}

/** An applicable order that depends only on the set of changes, never on how they arrived. */
export function orderChanges(changes: Iterable<LiveChange>): Ordered {
  const byId = new Map<string, LiveChange>();
  for (const c of changes) if (!byId.has(c.id)) byId.set(c.id, c);
  const lanes = new Map<number, LiveChange[]>(); // by client; -1: changes that only delete
  for (const c of byId.values()) {
    const lane = info(c).structs[0]?.client ?? -1;
    const l = lanes.get(lane);
    if (l) l.push(c); else lanes.set(lane, [c]);
  }
  const out: Ordered = { order: [], waiting: [], clashes: [], owned: new Map(), state: new Map() };
  const start = (c: LiveChange) => info(c).structs[0]?.clock ?? 0;
  for (const [client, all] of lanes) {
    all.sort((a, b) => start(a) - start(b) || (a.id < b.id ? -1 : 1));
    if (client === -1 || start(all[0]!) !== 0) continue;
    // Two computers with one id: it belongs to the one whose first change has the smaller record id.
    const owner = deviceOf(all[0]!);
    lanes.set(client, all.filter((c) => deviceOf(c) === owner || !out.clashes.push(c)));
  }
  const clients = [...lanes.keys()].sort((a, b) => b - a);
  const at = new Map<number, number>();
  for (let moved = true; moved;) {
    moved = false;
    for (const client of clients) {
      if (client === -1) continue;
      const lane = lanes.get(client)!;
      let i = at.get(client) ?? 0;
      for (; i < lane.length && ready(lane[i]!, out.state); i++) {
        const c = lane[i]!;
        moved = true;
        if (!fits(c, out.state, out.owned)) { out.clashes.push(c); continue; }
        take(c, out.state, out.owned);
        out.order.push(c);
      }
      at.set(client, i);
    }
  }
  for (const client of clients) {
    const lane = lanes.get(client)!;
    if (client === -1) for (const c of lane) (ready(c, out.state) ? out.order : out.waiting).push(c);
    else out.waiting.push(...lane.slice(at.get(client) ?? 0));
  }
  return out;
}
