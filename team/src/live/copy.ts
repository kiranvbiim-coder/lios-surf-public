// One computer's copy of a document: every change is kept; the visible Yjs document always equals rebuild(changes, refused).
import * as Y from "yjs";
import { WITHDRAW_MAX_COUNTER, WITHDRAW_MAX_TARGETS } from "../contract.ts";
import { NOTHING, fits, info, ready, take, undoCounters, withoutEffect, type LiveChange, type Owned } from "./changes.ts";
import { extend, keyOf, misplaced, structureOf, tooDeep, visible, type Guard, type HiddenText, type Roots, type Structure } from "./rebuild.ts";
import { contentHash } from "./content.ts";
import { after } from "./encode.ts";

export type CopyGuard = Guard | "recheck_fast_path" | "close_before_rebuild" | "unseen_while_open";
export interface Stored { author?: string; device?: string; changes?: Iterable<LiveChange>; refused?: Iterable<string>; unproven?: Iterable<string>; /** what the parts of the document are: without it nothing is said about what stands wrong in them */ roots?: Roots; off?: CopyGuard }

interface Step { name: string | undefined; ids: string[] }

export class LiveCopy {
  doc: Y.Doc;
  readonly author: string;
  /** The computer own changes are signed by. */
  device: string | undefined;
  readonly log = new Map<string, LiveChange>();
  readonly refused = new Set<string>();
  /** See RebuildOptions. */
  private unproven: ReadonlySet<string> = new Set();
  /** Told after `doc` changed: which types changed, or null when `doc` is a new object. */
  onChanged: ((types: ReadonlySet<Y.AbstractType<any>> | null) => void) | null = null;
  rebuilds = 0;
  private readonly waiting = new Map<string, LiveChange>();
  private readonly undoRecords: LiveChange[] = [];
  private out = new Set<string>();
  private mended = new Set<string>();
  private state = new Map<number, number>();
  private owned = new Map<number, Owned[]>();
  /** Kept between rebuilds, so the next one only adds what came since. */
  private structure: Structure | null = null;
  private since: LiveChange[] = [];
  private touched = new Set<Y.AbstractType<any>>();
  private open: Uint8Array[] = [];
  private openAs = 0;
  private cameWhileOpen = false;
  /**
   * The person cleared a key, and when they close, another value may show there: someone else's of the same moment, if theirs was
   * never seen by anyone, or one from an unconfirmed computer, which shows only on an empty key.
   */
  unsettled = false;
  /** Called before the document is rebuilt while something is open: it must be closed now. */
  onMustClose: () => void = () => { throw new Error("rebuilt with something open"); };
  private steps: Step[] = [];
  private undone: Step[] = [];
  private readonly roots: Roots | undefined;
  private readonly off: Guard | undefined;
  private readonly own: CopyGuard | undefined;

  /** `changes` and `refused`: what was stored; `clientId` must be new at every start (see ai.ts). `off`: tests only. */
  constructor(public clientId: number, stored: Stored = {}) {
    this.author = stored.author ?? String(clientId);
    this.device = stored.device; this.roots = stored.roots;
    this.own = stored.off;
    this.off = stored.off === "recheck_fast_path" || stored.off === "close_before_rebuild" || stored.off === "unseen_while_open" ? undefined : stored.off;
    for (const c of stored.changes ?? []) this.keep(c);
    for (const id of stored.refused ?? []) this.refused.add(id);
    this.unproven = new Set(stored.unproven ?? []);
    this.doc = this.replace();
    this.rebuilds = 0;
  }

  /** An own edit, shown at once and not a change yet: `close` makes one of everything typed since. `as`: another own id, the AI's. */
  type(fn: (doc: Y.Doc) => void, as = this.clientId): void {
    if (this.open.length && this.openAs !== as) throw new Error("close what is open first");
    this.openAs = this.doc.clientID = as;
    const collect = (u: Uint8Array) => { this.open.push(u); };
    this.doc.on("update", collect);
    let deleted = false;
    try { this.doc.transact((tr) => { fn(this.doc); deleted = tr.deleteSet.clients.size > 0; }); } finally { this.doc.off("update", collect); this.doc.clientID = this.clientId; }
    if (deleted && this.open.length && this.noteUnseen({ id: "", author: this.author, update: this.openUpdate()! })) this.unsettled = this.cameWhileOpen;
    if (deleted && this.keysInDoubt()) this.unsettled = true;
    this.tell();
  }
  /** All changes, whatever became of them, in one document that keeps what was deleted. Read only. */
  everything(): Y.Doc { return this.upToDate().full; }
  /** What was typed since the last close, as one update. */
  openUpdate(): Uint8Array | null {
    if (this.open.length > 1) this.open = [Y.mergeUpdates(this.open)];
    return this.open[0] ?? null;
  }
  /**
   * Ends the open change and with it an undo step. `name` gives it the id its signed record will have, and may cut it into
   * several; those, and all changes that name the same `step`, are one step (an AI answer).
   */
  close(name: (update: Uint8Array) => { id: string; update: Uint8Array; step?: string; over?: readonly string[] }[]): LiveChange[] {
    const update = this.openUpdate();
    if (!update) return [];
    const changes = name(update).map((c): LiveChange => ({ ...this.signer, ...c })), step = changes[0]!.step, ids = changes.map((c) => c.id);
    for (const c of changes) info(c);
    const again = this.unsettled && this.own !== "unseen_while_open" || this.notAsTyped; // only now: what can't be cut and named stays open
    this.open = []; this.cameWhileOpen = this.unsettled = this.notAsTyped = false;
    for (const c of changes) {
      this.keep(c);
      take(c, this.state, this.owned);
      this.since.push(c);
      this.noteUnseen(c);
    }
    // A step goes on although something else was closed in between: the AI's answer, or typing beside it.
    const at = step ? this.steps.findLastIndex((s) => s.name === step) : -1;
    this.steps.push(at < 0 ? { name: step, ids } : { name: step, ids: [...this.steps.splice(at, 1)[0]!.ids, ...ids] });
    if (!step || step !== this.passOver) this.undone = [];
    if (again) this.replace();
    return changes;
  }
  /** Set while `close` names its parts: a value was too large and was left out, so the document has to be read anew. */
  notAsTyped = false;
  /**
   * A change of this very session that was closed and signed elsewhere, from what had been saved of the open typing (its window had been silent and was
   * taken for gone). `unsent`: own changes made since that nobody else has. All of its letters are here: it stands in their place, and what was typed
   * after it is open again. The document stays as it is. False: it is no such change.
   */
  overtake(change: LiveChange, unsent: ReadonlySet<string>): boolean {
    const { structs, ds } = info(change), last = structs[structs.length - 1], end = last ? last.clock + last.len : 0, all = [...[...unsent].flatMap((id) => this.log.get(id)?.update ?? []), ...this.open];
    if (!all.length || (last && (last.client !== this.clientId || Y.getState(this.doc.store, last.client) < end))) return false;
    const rest = after(Y.mergeUpdates(all), this.clientId, end, ds); if (rest === false) return false;
    for (const id of unsent) { this.log.delete(id); this.refused.delete(id); }
    this.steps = this.steps.map((s) => ({ ...s, ids: s.ids.filter((id) => !unsent.has(id)) })).filter((s) => s.ids.length); this.steps.push({ name: change.step, ids: [change.id] });
    this.keep(change); this.open = rest ? [rest] : []; this.openAs = this.clientId; this.structure = null; this.upToDate(); this.out = this.effectless(); return true;
  }
  /** Reads the whole document anew, after something went wrong half way. */
  again(): void { this.structure = null; this.replace(); }
  /** Changes left out because they go too deep. */
  deep: readonly string[] = [];
  /** Drops what is open as if it had not been typed. */
  discard(): void { if (this.open.length) { this.open = []; this.cameWhileOpen = this.unsettled = false; this.replace(); } }
  /** One edit as one closed change. */
  edit(id: string, fn: (doc: Y.Doc) => void, step?: string): LiveChange | null {
    this.type(fn);
    return this.close((update) => [{ id, update, ...(step ? { step } : {}) }])[0] ?? null;
  }
  /** Further typing goes under another own id (this one turned out to be someone else's too). */
  useClient(id: number): void { if (this.open.length) throw new Error("close what is open first"); this.clientId = this.doc.clientID = id; }

  /**
   * Own changes that nobody else has or will ever have, as if never made. Refusing them is not enough: later typing would build
   * on their letters, and everyone else would wait for those for ever.
   */
  forget(ids: ReadonlySet<string>): void {
    if (this.open.length) throw new Error("close what is open first");
    if (![...ids].some((id) => this.log.has(id))) return;
    for (const id of ids) { this.log.delete(id); this.refused.delete(id); }
    const kept = this.undoRecords.filter((r) => !ids.has(r.id));
    this.undoRecords.splice(0, this.undoRecords.length, ...kept);
    for (const l of [this.steps, this.undone]) { const rest = l.map((s) => ({ ...s, ids: s.ids.filter((id) => !ids.has(id)) })).filter((s) => s.ids.length); l.splice(0, l.length, ...rest); }
    this.structure = null;
    this.replace();
  }

  /** The change now has the id of its signed record. */
  rename(from: string, to: string): void {
    const old = this.log.get(from);
    if (!old || from === to) return;
    if (this.log.has(to)) throw new Error("this id is taken");
    (old as { id: string }).id = to; // the same object everywhere: who made what follows
    this.log.delete(from); this.log.set(to, old);
    for (const set of [this.refused, this.out]) if (set.delete(from)) set.add(to);
    if (this.waiting.delete(from)) this.waiting.set(to, old);
    for (const l of [this.steps, this.undone]) for (const s of l) s.ids = s.ids.map((x) => (x === from ? to : x));
    for (const r of this.undoRecords) if (r.undo![from] !== undefined) { const { [from]: n, ...rest } = r.undo!; (r as { undo: Record<string, number> }).undo = { ...rest, [to]: n! }; }
    // Which of two computers owns a client id hangs on record ids.
    if (this.structure?.o.clashes.length) { this.structure = null; this.replace(); }
  }

  /** The step of an AI answer that is still being written: undo and redo leave it alone, and it does not end a redo. */
  passOver: string | null = null;
  /** Is there a step of this session to take back, or to put back? */
  get can(): { undo: boolean; redo: boolean } { return { undo: this.steps.some((s) => !s.name || s.name !== this.passOver), redo: this.undone.length > 0 }; }
  /** Takes this session's last own step back. What others built on it stays. The records belong in one local commit. */
  undo(id: string): LiveChange[] { return this.flip(id, this.steps, this.undone, false); }
  redo(id: string): LiveChange[] { return this.flip(id, this.undone, this.steps, true); }
  private flip(id: string, from: Step[], to: Step[], effect: boolean): LiveChange[] {
    for (;;) {
      const at = from.findLastIndex((s) => !s.name || s.name !== this.passOver);
      if (at < 0) return [];
      const step = from.splice(at, 1)[0]!, records = this.setEffect(id, step.ids, effect);
      if (records.length) { to.push(step); return records; }
    }
  }

  /** Takes back, or puts back, own changes by name: for an AI answer all changes it made, on behalf of who asked. */
  setEffect(id: string, targets: string[], effect: boolean): LiveChange[] {
    const counters = undoCounters(this.undoRecords, (x) => this.log.get(x), this.refused, this.unproven);
    const names: [string, number][] = [];
    for (const t of new Set(targets)) {
      const n = counters.get(t) ?? 0;
      if (this.log.get(t)?.author === this.author && !this.refused.has(t) && (n % 2 === 0) !== effect && n < WITHDRAW_MAX_COUNTER) names.push([t, n + 1]);
    }
    const records: LiveChange[] = [];
    for (let i = 0; i < names.length; i += WITHDRAW_MAX_TARGETS) {
      const record = { id: i ? `${id}.${i / WITHDRAW_MAX_TARGETS + 1}` : id, ...this.signer, update: NOTHING, undo: Object.fromEntries(names.slice(i, i + WITHDRAW_MAX_TARGETS)) };
      this.keep(record);
      records.push(record);
    }
    if (records.length) { if (this.outdated()) this.replace(); else this.out = this.effectless(); }
    return records;
  }

  /** Own steps of which only a part is taken back or put back: the screen says "undoing, not finished". */
  unfinished(): string[] { return [...this.halfDone().keys()]; }
  /** Brings them to where the newest record was heading. */
  finish(id: string): LiveChange[] {
    return [...this.halfDone()].flatMap(([step, { ids, effect }]) => this.setEffect(`${id}.${step}`, ids, effect));
  }
  private halfDone(): Map<string, { ids: string[]; effect: boolean }> {
    const counters = undoCounters(this.undoRecords, (x) => this.log.get(x), this.refused, this.unproven);
    const steps = new Map<string, string[]>(), out = new Map<string, { ids: string[]; effect: boolean }>();
    for (const c of this.log.values()) if (c.step && c.author === this.author && !this.refused.has(c.id)) { const l = steps.get(c.step); if (l) l.push(c.id); else steps.set(c.step, [c.id]); }
    for (const [step, ids] of steps) {
      const n = ids.map((x) => counters.get(x) ?? 0), effect = Math.max(...n) % 2 === 0;
      if (n.some((x) => (x % 2 === 0) !== effect)) out.set(step, { ids, effect });
    }
    return out;
  }

  /** Changes from anyone, in any order, any number of times. Hand over all that are there at once: the screen is told once. */
  add(...changes: LiveChange[]): void { this.update(changes, []); }
  /** The keeper's (or a sticky record's) word on one change. May be reversed later. */
  rule(id: string, refused: boolean): void { this.update([], [[id, refused]]); }
  ruleMany(verdicts: Iterable<readonly [id: string, refused: boolean]>): void { this.update([], verdicts); }
  /** Both at once, with one rebuild at most: nothing in between is ever shown. */
  update(changes: LiveChange[], verdicts: Iterable<readonly [id: string, refused: boolean]>, unproven = this.unproven): void {
    const moved = unproven !== this.unproven && (unproven.size !== this.unproven.size || [...unproven].some((id) => !this.unproven.has(id)));
    let judged = moved;
    if (moved) this.unproven = unproven;
    const fresh = changes.filter((c) => !this.log.has(c.id));
    for (const c of fresh) info(c); // throws on bytes that cannot be read, before anything is stored
    for (const c of fresh) { this.keep(c); if (!c.undo) this.waiting.set(c.id, c); }
    for (const [id, refused] of verdicts) { judged = true; if (refused) this.refused.add(id); else this.refused.delete(id); }
    if (fresh.length === 0 && !judged) return;
    let needRebuild = (judged || fresh.some((c) => c.undo)) && (moved || this.outdated());
    const out = this.out = this.effectless();
    for (let moved = true; moved;) {
      moved = false;
      for (const c of this.waiting.values()) {
        if (!ready(c, this.state)) continue;
        this.waiting.delete(c.id);
        moved = true;
        if (needRebuild && this.structure === null) continue;
        if (!fits(c, this.state, this.owned)) { this.structure = null; needRebuild = true; continue; } // one id, two computers: only the full order can settle it
        take(c, this.state, this.owned);
        this.since.push(c);
        if (needRebuild) continue;
        if (out.has(c.id) || this.unproven.has(c.id)) { needRebuild = true; continue; }
        if (this.open.length) this.cameWhileOpen = true;
        Y.applyUpdate(this.doc, c.update, "remote");
        this.doc.clientID = this.clientId; // Yjs draws a random id when it meets this one in an update (own changes read back)
        if (tooDeep(this.doc, c)) { this.structure = null; needRebuild = true; } else if (misplaced(this.doc, c) || (this.own !== "recheck_fast_path" && this.changedPast(c))) needRebuild = true;
      }
    }
    if (needRebuild) return void this.replace();
    this.tell();
  }
  private tell(): void {
    const touched = this.touched;
    this.touched = new Set();
    if (touched.size) this.onChanged?.(touched);
  }

  hash(): string { return contentHash(this.doc); }
  /** Does another computer have changes under this client id? */
  sharesId(client: number): boolean {
    const first = this.owned.get(client)?.[0]?.change;
    return (first !== undefined && (first.device ?? first.author) !== (this.device ?? this.author)) || (this.structure?.o.clashes.some((c) => info(c).structs[0]?.client === client) ?? false);
  }
  waitingIds(): string[] { return [...this.waiting.keys()]; }
  /** Did its author take it back? Also known for refused ones. */
  takenBack(id: string): boolean { return (undoCounters(this.undoRecords, (x) => this.log.get(x), this.refused, this.unproven).get(id) ?? 0) % 2 === 1; }
  /** Changes that have no effect now: refused, or taken back. */
  withoutEffect(): ReadonlySet<string> { return this.effectless(); }
  hidden(): HiddenText[] { return visible(this.upToDate(), this.out, { off: this.off, unproven: this.unproven, roots: this.roots }).hidden; }

  private get signer() { return { author: this.author, ...(this.device ? { device: this.device } : {}) }; }
  private keep(change: LiveChange): void {
    this.log.set(change.id, change);
    if (change.undo) this.undoRecords.push(change);
  }
  private effectless(): Set<string> { return withoutEffect(this.undoRecords, (id) => this.log.get(id), this.refused, this.unproven); }
  /** Does a change that is in the document now have, or no longer have, an effect? */
  private outdated(): boolean {
    const now = this.effectless();
    const applied = (id: string) => this.log.has(id) && !this.waiting.has(id);
    for (const id of now) if (!this.out.has(id) && applied(id)) return true;
    for (const id of this.out) if (!now.has(id) && applied(id)) return true;
    return false;
  }

  /** An unconfirmed computer has something on a key that a deletion may bring to light. */
  private keysInDoubt(): boolean { return this.unproven.size > 0 && this.mended.size > 0; }
  /** Would the full rebuild come out differently from what Yjs just did with this change? */
  private changedPast(change: LiveChange): boolean {
    const { structs: ranges, unseen, ds } = info(change);
    if (ds.clients.size > 0 && this.keysInDoubt()) return true;
    const near = this.out.size > 0 || this.mended.size > 0 || this.unproven.size > 0;
    if (!near && unseen.clients.size === 0) return false;
    for (const r of ranges) {
      const structs = this.doc.store.clients.get(r.client)!;
      for (let i = Y.findIndexSS(structs, r.clock); i < structs.length && structs[i]!.id.clock < r.clock + r.len; i++) {
        const s = structs[i]!;
        if (!(s instanceof Y.Item)) { // it pointed at something that is gone here; Yjs joins such leftovers, so look at each part
          const from = Math.max(s.id.clock, r.clock), to = Math.min(s.id.clock + s.length, r.clock + r.len); let at = from;
          for (const d of unseen.clients.get(r.client) ?? []) if (d.clock <= at && d.clock + d.len > at) at = d.clock + d.len; // in rising order, never overlapping
          if (at < to) return true;
          continue;
        }
        // Yjs may have joined it with an older dead value of the same author, so ask about the part that is this change's.
        if (Y.isDeleted(unseen, Y.createID(r.client, Math.max(s.id.clock, r.clock)))) {
          if (s.parentSub !== null && s.right === null) return true; // a value nobody saw came out on top
          continue;
        }
        if (!near) continue;
        const parent = s.parent as Y.AbstractType<any>;
        if (parent._item?.deleted) return true; // it landed in a container that may have to come back
        if (s.parentSub !== null && this.mended.has(keyOf(parent, s.parentSub))) {
          // Fine only when simply set on top of the newest remaining value, in one or more steps of this change.
          if (s.right !== null) return true;
          for (let it: Y.Item | null = s; it; it = it.left && Y.isDeleted(unseen, it.left.lastId) ? it.left : null) {
            if (it.left === null ? it.origin !== null : !Y.compareIDs(it.origin, it.left.lastId)) return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * An own edit that set a key and cleared it again: the key is empty here and in the rebuild, so nothing to do now. But Yjs
   * would let that dead value beat someone else's of the same moment, so the next remote change on the key must be rebuilt.
   */
  private noteUnseen(change: LiveChange): boolean {
    const { unseen } = info(change);
    if (unseen.clients.size === 0) return false;
    this.doc.transact((tr) => Y.iterateDeletedStructs(tr, unseen, (s) => {
      if (s instanceof Y.Item && s.parentSub !== null && s.right === null) this.mended.add(keyOf(s.parent as Y.AbstractType<any>, s.parentSub));
    }));
    return true;
  }

  private upToDate(): Structure {
    if (!this.structure || !extend(this.structure, this.since)) {
      this.structure = structureOf(this.off === "keep_structure" ? [...this.log.values()].filter((c) => !this.out.has(c.id)) : this.log.values(), this.roots); this.deep = this.structure.deep;
      const { o } = this.structure;
      this.state = new Map(o.state);
      this.owned = new Map([...o.owned].map(([client, l]) => [client, l.map((r) => ({ ...r }))]));
      this.waiting.clear();
      for (const c of o.waiting) this.waiting.set(c.id, c);
    }
    this.since = [];
    return this.structure;
  }

  private replace(): Y.Doc {
    if (this.open.length) { if (this.own === "close_before_rebuild") this.open = []; else this.onMustClose(); }
    this.out = this.effectless();
    if (this.off === "keep_structure") this.structure = null;
    const r = visible(this.upToDate(), this.out, { off: this.off, unproven: this.unproven, roots: this.roots });
    this.rebuilds++;
    const before = this.doc as Y.Doc | undefined;
    this.doc = r.doc;
    this.doc.clientID = this.clientId;
    this.mended = r.mended;
    this.touched = new Set();
    this.doc.on("afterTransaction", (tr: Y.Transaction) => { for (const t of tr.changed.keys()) this.touched.add(t); });
    if (before) { this.onChanged?.(null); before.destroy(); }
    return this.doc;
  }
}
