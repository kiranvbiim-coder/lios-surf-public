// Turns finished words into signed changes (CONTRACT 4.1, 5.4). When a change is closed is the host's business; this side makes sure that
// a number is never used twice, that nothing leaves before it is on the disk, and that words are kept while signing has to wait.
import { MAX_RECORD_BYTES, type B64, type Change, type ChangeKind, type DeviceId, type DocId, type Head, type Heads, type LocalStore, type Order, type Rid, type ScopeId } from "../contract.ts";
import { b64d, b64e, canonical, parseStrict } from "../codec.ts";
import type { Author } from "./author.ts";
import { NotAllowed } from "./author.ts";
import { deviceIsHere, mayReceive, type Evaluation } from "./evaluate.ts";
import type { RecordSet } from "./held.ts";
import type { Mark } from "./mark.ts";
import { newDevice, newIdentity, randomId, sign, type Held, type Identity } from "./records.ts";
import { place } from "./state.ts";

/** `by`: for `yjs`, the computer id the typing session was opened for (its Yjs id is made from it, 6.4). Default: this computer as it is now. */
export interface Word { doc: DocId; scope: ScopeId; kind: ChangeKind; content: Uint8Array; ai?: { name: string }; by?: DeviceId }
/** Typed text that was bound to keys this machine no longer uses. Nobody would show it as it is; the document layer has to type it again. */
export interface Redo { id: Rid; doc: DocId; scope: ScopeId; content: Uint8Array; ai?: { name: string } }
/** This computer's secrets, kept by the system and never part of a backup. `next`: new keys that wait for their number. */
export interface Keys { now: Identity; next?: Identity; old: Identity[]; /** see mark.ts */ mark?: Mark }
/** `machine`: something that belongs to this machine alone, such as its hardware number. Without it a copied computer is not noticed at its start. */
export interface Vault { load(): Promise<Keys | null>; save(k: Keys): Promise<void>; machine?(): string | undefined }

interface Waiting { doc: DocId; scope: ScopeId; kind: ChangeKind; content: B64; ai?: { name: string }; by: DeviceId; as?: Rid }
interface SavedRedo { id: Rid; doc: DocId; scope: ScopeId; content: B64; ai?: { name: string } }
const FILE = "words", ORDERS = "orders", FOLDER = "the folder";
/** How long one unanswered question may hold something up. The host's clock; it never decides an order. */
export const PATIENCE = 10_000;

export class Writer {
  waiting: Waiting[] = [];
  /** Words of this machine's earlier keys that did not count and were written again. */
  #again = new Set<Rid>();
  #redo: SavedRedo[] = [];
  /** Changes of this very computer that came from others and were not on this disk: some of the words that wait here may have gone out as these. */
  #back: Rid[] = [];
  /** Scopes (and the orders) where someone has confirmed that nobody holds something later of this computer than itself. */
  readonly #clear = new Map<string, Set<DeviceId>>();
  /** Someone says there is something later. Their word is no proof: it is asked for, and until it comes or the time is up, this waits. */
  readonly #doubts = new Map<string, { peer: DeviceId; since: number; /** the record that is missing here */ id: Rid; /** of an order: its term */ term?: number; /** said in a file: that can't be asked, so no time is up for it. It lasts until the record is here or its person goes on without it. */ file?: true }>();
  /** What files spoke of and its person went on without: named again, it holds nothing up. */
  readonly #without = new Set<Rid>();
  /** Those whose word turned out to be nothing. It holds up nothing any more. */
  readonly #empty = new Set<DeviceId>();
  /**
   * This disk is older than what others have seen of it: something signed with this very key came from them that was not here.
   * Its key signs no more changes.
   */
  putBack = false;
  /** Nothing at all is signed: the disk is an old one and has not caught up, or this is another machine and its person has not been asked yet. */
  held = false;
  /** This is a copy, and the computer it was copied from goes on: this one takes new keys and leaves that one alone. */
  stays = false;
  /** Its person went on over a hole of a damaged disk, and the new keys are not here yet. */
  holes = false;
  /** This team has a shared folder, and since the start it was not read: something later of this computer may lie there, also when nobody else is left who could say so. */
  unread = false;
  /** No new keys for now: a lost time is still away, and whoever has it knows and can reach only these (5.4). What was signed twice at one place is said again with them. */
  keepOld: () => boolean = () => false;
  /** Its person says to go on though nobody could be asked. */
  goOn(): void { this.held = this.putBack = this.unread = false; this.fresh = true; }

  private constructor(readonly store: LocalStore, readonly set: RecordSet, readonly author: Author, readonly vault: Vault, public keys: Keys, public fresh: boolean, readonly save: (list: Held[]) => Promise<void>) { this.putBack = !!keys.next; this.#tellOld(); }
  #tellOld(): void { this.author.myOld = new Set(this.keys.old.map((k) => k.id)); }
  /** `fresh`: these keys were made just now, so nobody can hold anything of theirs. */
  static async open(store: LocalStore, set: RecordSet, author: Author, vault: Vault, keys: Keys, fresh: boolean, save: (list: Held[]) => Promise<void>): Promise<Writer> {
    const w = new Writer(store, set, author, vault, keys, fresh, save), file = await store.readFile(FILE);
    if (file) {
      const v = parseStrict(file) as { words: Waiting[]; again: Rid[]; redo: SavedRedo[]; back?: Rid[] };
      w.waiting = v.words.filter((x) => !x.as || !set.has(x.as)).map(({ as: _as, ...x }) => x); // signed and saved just before the end
      w.#again = new Set(v.again); w.#redo = v.redo; w.#back = v.back ?? [];
    }
    return w;
  }
  #keepWords(): Promise<void> { return this.store.writeAtomic(FILE, canonical({ words: this.waiting, again: [...this.#again], redo: this.#redo, back: this.#back })); }

  /** The end of this computer's own row, whatever became of the changes in it. */
  #tail(scope: ScopeId): Head {
    const row = this.set.now.chains.rows.get(place(scope, this.author.me.id));
    let head: Head = { dseq: 0, id: this.set.team };
    for (const [dseq, all] of row ?? []) if (dseq > head.dseq) head = { dseq, id: all[0]!.id };
    return head;
  }
  /**
   * What a member's computer, or the shared folder, reports. Compared before the first new change is sent. `answered`: it has sent
   * everything it was asked for. Returns whether it had claimed something later and could not show it.
   */
  compare(peer: DeviceId, theirs: Heads, answered: boolean, now: number, file = false): boolean {
    let nothing = false;
    const claim = (what: string, later: boolean, id: Rid, term?: number) => {
      const key = `${what} ${peer}`, have = this.#doubts.get(key);
      if (later && !answered && (file || !this.#empty.has(peer)) && !this.#without.has(id)) { if (have?.id !== id) this.#doubts.set(key, { peer, since: have?.since ?? now, id, ...(term === undefined ? {} : { term }), ...(file || have?.file ? { file: true as const } : {}) }); return; }
      if (!later && have?.file && this.#stands(have)) return; // the record it named is here by now, but not yet the ones before it
      if (later && this.#doubts.has(key)) { nothing = true; this.#empty.add(peer); }
      this.#doubts.delete(key); this.#clears(what, peer);
    };
    for (const [scope, row] of Object.entries(theirs.seqs)) {
      const seen = Object.hasOwn(row, this.author.me.id) ? row[this.author.me.id]! : null;
      claim(scope, !!seen && (seen.dseq > this.#tail(scope).dseq || !this.set.has(seen.id)), seen?.id ?? "");
    }
    const { terms } = this.set.now;
    claim(ORDERS, theirs.orders.n > 0 && !this.set.has(theirs.orders.id) && theirs.orders.term === terms.term && terms.keeper === this.author.me.id, theirs.orders.id, theirs.orders.term);
    return nothing;
  }
  /** A scope this computer has just made: nobody can have anything of it. */
  made(scope: ScopeId): void { this.#clears(scope, this.author.me.id); }
  /** The shared folder has nothing later of this computer in any scope that is known here. */
  nothingLater(): void { const by = FOLDER; for (const scope of this.set.now.now.scopes.keys()) this.#clears(scope, by); this.#clears(ORDERS, by); }
  #clears(what: string, by: DeviceId): void { const all = this.#clear.get(what); if (all) all.add(by); else this.#clear.set(what, new Set([by])); }
  /** The connection ended, or the time is up: a word without proof holds nothing up any longer. */
  drop(peer: DeviceId): void { for (const [key, d] of this.#doubts) if (d.peer === peer && !d.file) this.#settle(key); }
  overdue(now: number): DeviceId[] {
    const late = [...this.#doubts].filter(([, d]) => !d.file && now - d.since >= PATIENCE);
    for (const [key, d] of late) { this.#empty.add(d.peer); this.#settle(key); }
    return [...new Set(late.map(([, d]) => d.peer))];
  }
  #settle(key: string): void { this.#doubts.delete(key); const [what, peer] = key.split(" ") as [string, DeviceId]; this.#clears(what, peer); }
  /**
   * What a file named is still missing, and whoever said it is in. An order is not here before it lies on the line that is judged: with one before it missing, the next number
   * would be one that was given long ago. A newer term, or two ends that everybody sees, are no question of a missing file any more.
   */
  #stands(d: { peer: DeviceId; id: Rid; term?: number }): boolean {
    const e = this.set.now, { terms } = e; if (!deviceIsHere(e, d.peer)) return false;
    return d.term === undefined ? !this.set.has(d.id) : terms.term === d.term && !terms.split && !terms.path.some((h) => h.id === d.id);
  }
  #fileDoubts(): [string, { peer: DeviceId; since: number; id: Rid; term?: number }][] {
    return [...this.#doubts].filter(([key, d]) => { if (!d.file) return false; if (this.#stands(d)) return true; if (this.set.has(d.id)) this.#settle(key); else this.#doubts.delete(key); return false; });
  }
  /** Orders of this very computer that hang without the one before them: it has given numbers that it does not know. */
  #hanging(): Rid[] { if (!this.set.has(this.set.team)) return []; const { terms } = this.set.now, me = this.author.me.id; return terms.aside.flatMap((h) => { const o = h.rec as Order; return o.keeper === me && o.term === terms.term && !this.set.has(o.prev) && !this.#without.has(h.id) ? [h.id] : []; }); }
  #hung: number | null = null;
  /** Since when something this computer wrote later is known to be missing on this disk, and whose computers name it. Then the disk is an older one than its mark could tell. */
  lacks(now: number): { since: number; by: DeviceId[] } | null {
    if (!this.set.has(this.set.team)) return null; // nothing of the team is here yet: whoever comes in
    const all = this.#fileDoubts(); this.#hung = !this.holes && !this.#mayAll() && this.#hanging().length ? this.#hung ?? now : null;
    return all.length || this.#hung !== null ? { since: Math.min(this.#hung ?? Infinity, ...all.map(([, d]) => d.since)), by: [...new Set(all.map(([, d]) => d.peer))] } : null;
  }
  /** Its person goes on without it. */
  goWithout(): void { for (const [key, d] of this.#fileDoubts()) { this.#without.add(d.id); this.#settle(key); } for (const id of this.#hanging()) this.#without.add(id); this.#hung = null; }
  #isClear(what: string): boolean { this.#fileDoubts(); return this.#clear.has(what) && ![...this.#doubts.keys()].some((k) => k.startsWith(`${what} `)); }
  /** Nobody else ever was in the team, as far as this disk knows. Computers of this very person that are out by now are nobody else: whoever once took new keys alone would else wait for ever for somebody to ask. */
  get single(): boolean { const e = this.set.now, all = e.now.deviceOwner, me = this.author.me.id, mine = all.get(me); return all.size === 1 || (mine !== undefined && [...all].every(([d, p]) => d === me || (p === mine && !deviceIsHere(e, d)))); }
  #mayAll(): boolean { return this.fresh || (this.single && !this.unread); }
  /** The check of 5.4 is done, as far as anyone here could answer it. */
  get settled(): boolean { return this.#mayAll() || this.#isClear("team"); }
  /** With the keys of an old disk the word of somebody who is out by now counts for nothing: he does not know what was numbered since. */
  // `holes`: a term of its own has begun, and all the others are out: nobody can ever say that nothing is later. An old backup does not know who came in after it.
  mayNumber(): boolean { return this.#mayAll() || (this.holes && this.putBack && !this.held && this.nobodyElse()) || (this.#isClear(ORDERS) && (this.holes || !this.#hanging().length) && (!this.putBack || [...this.#clear.get(ORDERS)!].some((d) => deviceIsHere(this.set.now, d)) || (this.#clear.get(ORDERS)!.has(FOLDER) && this.nobodyElse()))); }
  #maySign(scope: ScopeId): boolean {
    return !this.held && !this.putBack && (this.#mayAll() || this.#isClear(scope) || !this.set.now.now.scopes.has(scope) || (this.#alone(scope) && !this.unread)) && deviceIsHere(this.set.now, this.author.me.id);
  }

  /** Between two sides words are written only with a key that nobody has who is out on one of them; else they wait here (6.3). */
  #onlyOurs(scope: ScopeId): boolean { const e = this.set.now; return !e.terms.sides?.waits || [...(e.now.scopes.get(scope)?.holders ?? [])].every((d) => d === this.author.me.id || mayReceive(e, d, scope)); }
  /** No other computer may have this scope, for example since the other person of a chat went. Then nobody can say more about it than this disk. */
  #alone(scope: ScopeId): boolean { const e = this.set.now; return ![...e.now.deviceOwner.keys()].some((d) => d !== this.author.me.id && mayReceive(e, d, scope)); }

  /** Saves words, as a signed change if possible (returned: it may be sent), else as they are. */
  async write(word: Word): Promise<Held | null> {
    if (word.content.length > MAX_RECORD_BYTES * 0.74) throw new RangeError("a change holds at most 1 MiB: split it");
    const me = this.author.me.id, by = word.by ?? me;
    if (word.kind === "yjs" && by !== me) { this.#redo.push({ id: randomId(), doc: word.doc, scope: word.scope, content: b64e(word.content), ...(word.ai ? { ai: word.ai } : {}) }); await this.#keepWords(); return null; }
    const { waiting } = this, blocked = waiting.some((w) => w.scope === word.scope);
    if (!blocked) { const h = this.#sign(word); if (h) { await this.save([h]); return h; } }
    waiting.push({ ...word, content: b64e(word.content), by });
    await this.#keepWords();
    return null;
  }
  #sign(w: Omit<Word, "by">, after?: Head): Held | null {
    const e = this.set.now, key = this.#maySign(w.scope) && this.#onlyOurs(w.scope) ? this.author.writeKey(w.scope) : null;
    if (!key) return null;
    const { dseq, id } = after ?? this.#tail(w.scope), me = this.author.me, at = { team: this.set.team, scope: w.scope, epoch: key.epoch, kid: key.kid, doc: w.doc, device: me.id, dseq: dseq + 1 };
    const h = sign({ v: 1, type: "change", ...at, author: this.author.person, dprev: id, last: e.terms.head.id, kind: w.kind, ...(w.ai ? { ai: w.ai } : {}), ct: this.author.ring.layer.encrypt(at, key.key, w.content) }, me);
    const { code } = e.now.access(h.rec as Change, h, e.chains, e.early.lower.get(w.doc));
    if (code === "NO_ACCESS" || code === "ROLE_FORBIDDEN") throw new NotAllowed(code, "change");
    return h;
  }
  /**
   * This disk was put back, and a word that still waits on it had long been signed and sent: what others give back shows it. It must not be
   * said a second time. Whoever holds it may come later than the first words of the new keys; then it is there twice, which is better than lost.
   */
  async cameBack(fresh: Held[], keep = this.keepOld()): Promise<void> {
    const mine = new Set([this.author.me.id, ...this.keys.old.map((k) => k.id)]), list = fresh.filter((h) => h.rec.type === "change" && mine.has(h.rec.device));
    if (!list.length) return;
    if (!keep && list.some((h) => (h.rec as Change).device === this.author.me.id)) this.putBack = true;
    this.#back.push(...list.map((h) => h.id));
    await this.#keepWords();
  }
  async #dropSaid(): Promise<void> {
    if (!this.#back.length) return;
    const left: Rid[] = [];
    for (const id of this.#back) {
      const c = this.set.get(id)?.rec as Change | undefined, content = c && this.#open(c);
      if (!c) continue; // not saved after all: it will be given again
      if (this.#again.has(id)) continue; // it does not count, and what waits is this very word, said again
      if (content === null) { left.push(id); continue; } // its key is still on the way
      const at = this.waiting.findIndex((w) => w.by === c.device && w.doc === c.doc && w.kind === c.kind && w.content === content);
      if (at >= 0) this.waiting.splice(at, 1);
    }
    if (left.length === this.#back.length) return;
    this.#back = left;
    await this.#keepWords();
  }
  #open(c: Change): string | null { const k = this.author.ring.get(c.scope, c.kid), t = k && this.author.ring.layer.decrypt(c, k.key, c.ct); return t ? b64e(t) : null; }
  /** Given by who keeps documents: a word that will never be signed, since its person may not write there any more. True: it is kept elsewhere now, and need not wait here. */
  notAllowed: ((w: Word) => Promise<boolean>) | null = null;
  /** Signs what waited, in its order. Called whenever something changed. */
  async flush(): Promise<Held[]> {
    await this.#dropSaid();
    const stale = this.waiting.filter((w) => w.kind === "yjs" && w.by !== this.author.me.id);
    if (stale.length) { this.#redo.push(...stale.map(({ doc, scope, content, ai }) => ({ id: randomId(), doc, scope, content, ...(ai ? { ai } : {}) }))); this.waiting = this.waiting.filter((w) => !stale.includes(w)); await this.#keepWords(); }
    const out: Held[] = [], ends = new Map<ScopeId, Head>(), stuck = new Set<ScopeId>(), done = new Set<Waiting>(), gone = new Set<Waiting>(), sure = !this.held && !this.putBack && !this.set.now.terms.sides?.waits; // else it may still turn out that he is in
    for (const w of this.waiting) {
      if (stuck.has(w.scope)) continue;
      let h: Held | null = null;
      try { h = this.#sign({ ...w, content: b64d(w.content) }, ends.get(w.scope)); } catch (e) { if (!(e instanceof NotAllowed)) throw e; if (sure && (await this.notAllowed?.({ ...w, content: b64d(w.content) }))) gone.add(w); else stuck.add(w.scope); continue; }
      if (!h) { if (sure && (await this.notAllowed?.({ ...w, content: b64d(w.content) }))) gone.add(w); else stuck.add(w.scope); continue; } // without a key, too: whoever is out gets none
      w.as = h.id; done.add(w); out.push(h); ends.set(w.scope, { dseq: (h.rec as Change).dseq, id: h.id });
    }
    if (gone.size) { this.waiting = this.waiting.filter((w) => !gone.has(w)); await this.#keepWords(); }
    if (!out.length) return out;
    await this.#keepWords(); // first the names of what is about to be saved: after a crash nothing is written twice
    await this.save(out);
    this.waiting = this.waiting.filter((w) => !done.has(w));
    await this.#keepWords();
    return out;
  }

  // ---- a disk that was put back (CONTRACT 5.4) ----
  /** This main computer's disk was put back and it is not the owner's: the owner has to name another one. */
  get waitsForOwner(): boolean { const e = this.set.now, me = this.author.me.id; return this.putBack && !this.stays && e.terms.keeper === me && !e.now.isOwners(me); }
  /** One step towards new keys; true if something was written. `reported`: has another computer said that it has the order up to there? */
  async renew(reported: (n: number) => boolean): Promise<boolean> {
    const e = this.set.now, me = this.author.me;
    if (!deviceIsHere(e, me.id)) return false;
    if (this.keepOld()) return this.#writeAgain();
    if (!this.putBack && [...e.chains.rows].some(([key, row]) => key.endsWith(`/${me.id}`) && [...row.values()].some((all) => all.length > 1))) this.putBack = true;
    // Only the owner can name another main computer. Until then this one goes on numbering for the others; its own words wait.
    if (!this.putBack || this.waitsForOwner) return this.#writeAgain();
    const next = this.keys.next ?? newIdentity();
    if (!this.keys.next) { this.keys = { ...this.keys, next }; await this.vault.save(this.keys); }
    const add = this.set.controls.find((h) => h.rec.type === "device_add" && h.rec.new_device.device === next.id && e.verdicts.get(h.id)!.status !== "refused"); // refused: there was no place for it, so it is asked again
    if (!add) {
      let h: Held;
      try { h = this.author.addComputer(this.author.person, newDevice(next, { team: this.set.team, person: this.author.person, act: "add", ref: me.id })); }
      catch (x) { if (x instanceof NotAllowed) return false; throw x; } // no place free now: tried again next time, the words wait
      await this.save([h]);
      return true;
    }
    if (e.terms.keeper === me.id && !this.stays) {
      // The last act of the old main computer: the new keys get their number. Handing over before that would leave nobody who can give it.
      // And someone else has to have it first: until then nobody would let the new keys in.
      const n = e.positions.get(add.id);
      if (n === undefined || !reported(n)) return false;
      await this.save([this.author.assignKeeper(next.id)]);
      return true;
    }
    if (!e.now.deviceHere(next.id)) return false;
    const { stays } = this; // what the other machine writes is its own: it is neither retired nor said again
    this.keys = { now: next, old: stays ? [] : [me, ...this.keys.old], ...(this.keys.mark ? { mark: this.keys.mark } : {}) }; this.#tellOld();
    await this.vault.save(this.keys);
    this.author.ring.reader(next.id, next.box);
    this.author.me = next; this.fresh = true; this.putBack = this.stays = false;
    if (!stays) await this.save([this.author.retire(me.id, e.now.takenAlong(me.id))]);
    await this.#writeAgain();
    return true;
  }
  nobodyElse(e: Evaluation = this.set.now): boolean { const { now, next, old } = this.keys, mine = new Set([now.id, ...(next ? [next.id] : []), ...old.map((k) => k.id)]); return ![...e.now.deviceOwner.keys()].some((d) => !mine.has(d) && deviceIsHere(e, d)); }
  /**
   * Is it certain that this change of an earlier key of this machine will never count? Only then may its words be written again: a number
   * that is still on its way, or the new key of a chat, which says what was held there of a computer that went, could let it in after all,
   * and the words would be there twice.
   */
  #outForGood(h: Held): boolean {
    const e = this.set.now, c = h.rec as Change, { code } = e.verdicts.get(h.id)!, { ordered } = e;
    // Behind a hole of a damaged disk: once the going of these keys has its number and does not name it, it stays out, also if what is missing turns up.
    // Named by it, it waits for what is missing; where nobody else is left, nobody will bring that.
    // In a private chat somebody could still name it with a new key if the rest turned up: then it is there twice, which is better than never.
    if (code === "SEQ_GAP") { const gone = ordered.goneDevices.get(c.device); return !!gone && (c.scope === "team" ? gone.uptos.every((u) => e.chains.covers(u, h, c) === "no") || (this.holes && this.nobodyElse(e)) : this.holes); }
    if (code !== "EQUIVOCATION" && code !== "NOT_MEMBER") return false;
    if (e.positions.has(h.id)) return true;
    const key = place(c.scope, c.device);
    if (c.scope === "team") return (code === "EQUIVOCATION" && (ordered.heads.get(key)?.dseq ?? 0) >= c.dseq) || !ordered.deviceHere(c.device);
    // In a private scope anyone there can still name it with a new key, and does so by itself (5.1). It is over only when the numbered words of
    // this computer went another way.
    const row = e.chains.rows.get(key)!, was = ordered.heads.get(key), from = (h: Held | undefined, to: number): Held | undefined => { while (h && (h.rec as Change).dseq > to) { const { dseq, dprev } = h.rec as Change; h = row.get(dseq - 1)?.find((x) => x.id === dprev); } return h; };
    if (!was) return false;
    const n = Math.min(c.dseq, was.dseq);
    return from(h, n)?.id !== from(this.set.get(was.id), n)?.id;
  }
  /** This one did not count, and its words have been said once more. */
  saidAgain(id: Rid): boolean { return this.#again.has(id); }
  /** Words of earlier keys for which that is not certain yet. They have to stay on the screen until it is. */
  get unsettled(): Held[] {
    const e = this.set.now, ids = new Set([...this.keys.old, ...(this.keepOld() ? [this.author.me] : [])].map((k) => k.id)), out: Held[] = [];
    if (ids.size) for (const [key, row] of e.chains.rows) if (ids.has(key.slice(key.indexOf("/") + 1))) for (const all of row.values()) for (const h of all) if (["EQUIVOCATION", "NOT_MEMBER", "SEQ_GAP"].includes(e.verdicts.get(h.id)!.code ?? "") && !this.#again.has(h.id) && !this.#outForGood(h)) out.push(h);
    return out;
  }
  /** What this machine wrote with older keys and does not count, for example the losing one of two changes with one number, is said again. */
  async #writeAgain(): Promise<boolean> {
    const e = this.set.now, lost: Waiting[] = [];
    let any = false;
    for (const old of [...this.keys.old, ...(this.keepOld() ? [this.author.me] : [])]) for (const [key, row] of e.chains.rows) if (key.endsWith(`/${old.id}`)) for (const all of row.values()) for (const h of all) {
      const c = h.rec as Change;
      if (this.#again.has(h.id) || !this.#outForGood(h)) continue;
      const content = this.#open(c);
      if (content === null) continue;
      this.#again.add(h.id); any = true;
      if (c.kind === "snapshot") continue; // anyone can make a new one
      if (c.kind === "yjs") this.#redo.push({ id: h.id, doc: c.doc, scope: c.scope, content, ...(c.ai ? { ai: c.ai } : {}) });
      else lost.push({ by: this.author.me.id,  doc: c.doc, scope: c.scope, kind: c.kind, content, ...(c.ai ? { ai: c.ai } : {}) });
    }
    if (!any) return false;
    this.waiting = [...lost, ...this.waiting];
    await this.#keepWords();
    return true;
  }
  /** Text that has to be typed again by the document layer, because its Yjs ids belong to earlier keys of this machine (6.4). Not sent until then. */
  get redo(): Redo[] { return this.#redo.map((r) => ({ ...r, content: b64d(r.content) })); }
  redoing(id: Rid): boolean { return this.#redo.some((r) => r.id === id); }
  /** "These are typed again, as these." One write to the disk, so they are never lost and never there twice. */
  async redone(ids: Rid[], words: Word[]): Promise<void> {
    const by = this.author.me.id;
    if (words.some((w) => w.kind === "yjs" && (w.by ?? by) !== by)) throw new Error("typed in a session of the old keys");
    this.#redo = this.#redo.filter((r) => !ids.includes(r.id));
    this.waiting.push(...words.map((w) => ({ ...w, content: b64e(w.content), by })));
    await this.#keepWords();
  }
}
