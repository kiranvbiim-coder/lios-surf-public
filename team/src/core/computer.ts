// One computer of the team: its disk, its keys, and what it does when something arrives. The host owns connections and timers and calls
// `receive`, `tick` and `news`; everything runs one after the other, so no answer rests on half a change.
import { LEVEL_RANK, STRIKES_TO_CLOSE, type Acl, type AclSet, type AnyRecord, type B64, type Change, type ChangeKind, type DeviceId, type PersonId, type DocId, type Heads, type KeeperAssign, type Level, type Order, type LocalStore, type Message, type RefusalCode, type Rid, type ScopeId, type TeamId, WANT_MAX_IDS } from "../contract.ts";
import { b64d, b64e, canonical, parseStrict } from "../codec.ts";
import { Author, NotAllowed } from "./author.ts";
import { deviceIsHere, isHeard, personIsHere, type Evaluation } from "./evaluate.ts";
import { answer, farewell, headsFor, takeIn, wantsFrom } from "./exchange.ts";
import { RecordSet } from "./held.ts";
import { JoinDesk } from "./join.ts";
import { makeOrder, makeOrders, makeStart, mayNumber, nextItems } from "./keeper.ts";
import { KeyRing, sodiumKeys, type KeyLayer } from "./keys.ts";
import { BUSY, DAMAGED, found, holes, HOUR, isHere, machineMark, LOST_MAX, missing, NAMES_MAX, OUT_MAX, OWN_MAX, type Lost, type Mark, NotNoted, type Rows, type NotYet, type StartWord } from "./mark.ts";
import { LACKS_MAX, isMessage } from "./messages.ts";
import { deviceAccepts, deviceIdOf, encode, newDevice, newIdentity, proveReturn, publicKeys, read, readChecked, randomId, returnProven, sign, type Held, type Identity } from "./records.ts";
import { reportedNumber, statusOf, type Status } from "./status.ts";
import { PATIENCE, Writer, type Redo, type Vault, type Word } from "./writer.ts";

/** A lost time taken up, and not saved yet. `ask`: who came in with it, where nothing proves that they are still in. */
interface Up { s: RecordSet; fresh: Held[]; list: Held[]; ask: { person: PersonId; name: string }[]; apart: Rid[] }
interface Peer { heads: Heads | null; asked: Set<string>; strikes: number; told: string; /** keys it says it was given and cannot open */ lacks: { scope: ScopeId; kid: B64 }[]; /** questions not answered to their end; each is followed by a ping, and the pong comes after the whole answer */ open: number; /** when it last sent something new, or was asked */ since: number; /** something new came since it was last asked everything */ got: boolean; /** wants to hear again what this one has */ again: boolean; /** the owner on a new computer, proved by the rescue key */ guest: boolean; /** was asked on this line for words that stand twice at one place */ rows?: boolean }
/** Bytes kept from the shared folder of each computer whose person is out, of what has no number. */
const OUT_MOST = 256 << 10;
/** So far above the last known term the next one begins after an old backup: the lost time may have used the ones between. */
const TERMS_ON = 50;
/** Records after which somebody is in or out. */
const WHO: ReadonlySet<string> = new Set(["member_add", "device_add", "member_remove", "member_leave", "device_retire", "owner_return"]);
/** Of two lists of rights the lower right for each; for `me` the first one's. */
function stricter(x: Acl, y: Acl, me: PersonId): Acl {
  const low = (a: Level, b: Level): Level => (LEVEL_RANK[a] <= LEVEL_RANK[b] ? a : b), of = (a: Acl, p: PersonId): Level => (Object.hasOwn(a.people, p) ? a.people[p]! : a.default);
  return { default: low(x.default, y.default), people: Object.fromEntries([...new Set([...Object.keys(x.people), ...Object.keys(y.people), me])].map((p) => [p, p === me ? of(x, p) : low(of(x, p), of(y, p))])) };
}
const CHECKED = "checked", JOINS = "joins", PIN = "pin", START = "start", LOST = "lost", ROWS = "rows", LENT = "lent", APART = "apart";
/** So long the same removal, asked for once more, is done though the place for the keys does not take it. */
const INSIST = 600_000;

export class Computer {
  readonly peers = new Map<DeviceId, Peer>();
  /** Last reports of what is on other disks, also of computers that are away now. */
  readonly reports = new Map<DeviceId, Heads>();
  readonly refusals: { code: RefusalCode; id?: Rid; from?: DeviceId }[] = [];
  readonly #aside = new Map<Rid, Held>();
  #later: Held[] = []; // records whose keys were not opened yet
  #queue: Promise<unknown> = Promise.resolve();
  #entries = 0;
  #collecting = { term: 0, since: 0 }; // when everyone here was asked what they have, for which term
  /** Computers that did not answer in time when this one became the main computer. What only they have gets its number later. */
  startedWithout: DeviceId[] = [];
  /** The host's clock. It limits waiting and decides nothing else. */
  clock: () => number = Date.now;
  #passed = 0; #last: number | null = null;
  /** Time that has gone by here: the clock's steps forward added up. One set back by a year makes nobody wait a year. */
  time(): number { const t = this.clock(); if (this.#last !== null && t > this.#last) this.#passed += t - this.#last; this.#last = t; return this.#passed; }
  /** Told once for all that came together, after it is on the disk. A big document takes 2,000 changes at once almost as fast as one. */
  onSaved: ((list: Held[]) => void) | null = null;
  writer!: Writer;
  readonly desk: JoinDesk;
  /** Set while the owner comes back on this computer: the rescue key, only in memory and only until the return is written. */
  returning: Identity | null = null;
  private constructor(readonly store: LocalStore, readonly set: RecordSet, readonly author: Author) { this.desk = new JoinDesk(set, () => this.me); }
  get me(): DeviceId { return this.author.me.id; }
  get ring(): KeyRing { return this.author.ring; }

  // ---- start ----
  /** A new team; `rescue` is the owner's own recovery key and is not kept here. */
  static async create(store: LocalStore, vault: Vault, team: string, owner: string, rescue: Identity, me = newIdentity(), layer: KeyLayer = sodiumKeys): Promise<Computer> {
    const key = layer.newKey(1), at = { team: "genesis", scope: "team" }, mine = publicKeys(me);
    const genesis = sign({ v: 1, type: "team_genesis", name: team, owner: { person: me.id, name: owner, ...mine }, recovery: { person: me.id, sign_pub: rescue.sign.pub, box_pub: rescue.box.pub }, keeper: me.id,
      epoch1: { kid: key.kid, wraps: layer.grant(at, key, [{ id: me.id, box_pub: me.box.pub }]), recovery_wraps: layer.grant(at, key, [{ id: rescue.sign.pub, box_pub: rescue.box.pub }]) } }, me);
    await vault.save({ now: me, old: [] });
    return Computer.#start(store, vault, genesis.id, true, layer, [genesis]);
  }
  /** A computer that was let in, or comes back as the owner: it knows the team's id and gets the rest from others. */
  static async enter(store: LocalStore, vault: Vault, team: TeamId, me: Identity, rescue: Identity | null = null, layer: KeyLayer = sodiumKeys): Promise<Computer> {
    await vault.save({ now: me, old: [] });
    const c = await Computer.#start(store, vault, team, true, layer);
    c.returning = rescue;
    return c;
  }
  /** `putBack`: the host knows that this disk came back from an old copy. Usually it is found out here (mark.ts). */
  static async open(store: LocalStore, vault: Vault, team: TeamId, o: { putBack?: boolean; layer?: KeyLayer } = {}): Promise<Computer> { return Computer.#start(store, vault, team, false, o.layer ?? sodiumKeys, [], o.putBack); }
  static async #start(store: LocalStore, vault: Vault, team: TeamId, fresh: boolean, layer: KeyLayer, first: Held[] = [], putBack = false): Promise<Computer> {
    const keys = await vault.load();
    if (!keys) throw new Error("no device keys here: this computer needs new ones and an invitation");
    const ring = new KeyRing({ id: keys.now.id, box: keys.now.box }, layer), set = new RecordSet(team);
    for (const k of keys.old) ring.reader(k.id, k.box);
    const c = new Computer(store, set, new Author(set, ring, keys.now)), list: Held[] = [], mark = await store.readFile(CHECKED), upTo = mark ? (parseStrict(mark) as { n: number }).n : 0;
    for await (const bytes of store.readAll()) {
      if (c.#entries++ < upTo) { list.push(readChecked(bytes)); continue; }
      const r = read(bytes, team);
      if ("ok" in r) list.push(r.ok);
    }
    set.pins = () => c.#pins(); set.past = () => c.#past;
    const pin = await store.readFile(PIN);
    if (pin) { const p = parseStrict(pin) as { id: Rid; stood?: Rid[]; declined?: Rid[] }; c.#pin = c.#pinned = p.id; c.#past = { stood: p.stood ?? [], declined: p.declined ?? [] }; }
    if (list.some((h) => h.id === team)) set.add(list); // without the first record nothing can be judged: a damaged disk begins like a newcomer's, and at the next start the rest of it is there again
    const joins = await store.readFile(JOINS);
    if (joins) for (const [k, n] of Object.entries(parseStrict(joins) as Record<string, number>)) c.desk.failed.set(k, n);
    c.writer = await Writer.open(store, set, c.author, vault, keys, fresh, (l) => c.#save(l));
    c.author.held = () => c.writer.held; c.writer.keepOld = () => c.#lost.length > 0;
    if (!fresh) await c.#look(putBack);
    if (first.length) await c.#save(first); else if (set.size) c.#learn(set.controls);
    await c.#stamp();
    return c;
  }

  /** For the host: this store holds what was still right of a damaged one. Whatever opens it from now on treats it as an old disk with holes. */
  static async damaged(store: LocalStore): Promise<void> { await store.writeAtomic(START, canonical(DAMAGED)); await store.commit(); }

  // ---- is this disk the one this computer had last? (5.4, mark.ts) ----
  #disk: StartWord | null = null; #stamped = 0; #ordered = false; #noted = true; #why: "put back" | "other machine" = "put back";
  /** Computers of the team that have given all they have since the start. */
  #heard = new Set<DeviceId>();
  /** Computers of the team whose word since this disk came back was read whole in the folder, also if they name something that is missing here. Enough for this person's own word, not for going on by itself. */
  #said = new Set<DeviceId>();
  /** Those whose word is enough for its person to go on. */
  #known(): DeviceId[] { if (!this.set.has(this.set.team)) return []; const e = this.#view(), gone = this.#gone(); return [...new Set([...this.#there(), ...[...this.#said].filter((d) => deviceIsHere(e, d) && !gone.has(d))])]; }
  /** The disk is an old one: read what others have, write drafts, sign nothing, until everything that was signed or known here is back. */
  async #look(told: boolean): Promise<void> {
    const w = this.writer, mark = w.keys.mark, file = await this.store.readFile(START), lost = await this.store.readFile(LOST); this.#lost = lost ? (parseStrict(lost) as Lost[]) : []; const rows = await this.store.readFile(ROWS); if (rows) this.#rows = parseStrict(rows) as Rows[]; const lent = await this.store.readFile(LENT), apart = await this.store.readFile(APART); this.#lent = lent ? (parseStrict(lent) as { to?: DeviceId }).to ?? null : null; this.#apart = apart ? (parseStrict(apart) as Rid[]) : []; this.#sureThere = !!mark?.sure; for (const l of mark?.open ?? []) if (!this.#lost.some((x) => b64e(canonical(x)) === b64e(canonical(l)))) this.#lost.push(l); this.#disk = file ? (parseStrict(file) as StartWord) : null; w.unread = !!(await this.store.readFile("folder"))?.length; // src/app/folder-core.ts, storeName
    const is = found(mark, this.#disk, w.vault.machine?.(), (id) => this.set.has(id));
    // The mark beside the keys proves that this disk is not an old one: whoever was let in since would be named in it. With all the others out there is nobody to wait for;
    // else an owner whose colleagues have gone could let nobody in any more after the next start.
    if (is === "same" && !told) { if (mark && this.set.has(this.set.team) && !w.unread && w.nobodyElse()) w.fresh = true; return; }
    if (mark && this.#disk?.decided === mark.word) { w.putBack = true; w.stays = !!this.#disk.stays; w.held = this.#over = !!this.#disk.over; w.holes = (this.#over && !!this.#disk.damaged) || !!this.#disk.holes; return; }
    w.held = true; this.#why = is === "other machine" ? is : "put back";
  }
  /**
   * Why this computer signs nothing at the moment. `missing`: things it did or knew that nobody has given back yet; `heard`: others that have given
   * all they have. "put back" ends by itself as soon as nothing is missing; if nobody can help, its person says `goOn`. "other machine" is a
   * question for its person: `moveIn`.
   */
  get held(): { why: "put back" | "other machine"; missing: number; heard: DeviceId[]; /** `goOn` does something now */ may_go_on: boolean; /** not a backup: a part of this disk could not be read any more */ damaged?: true } | null { return this.writer.held ? { why: this.#why, missing: this.#missing().length, heard: this.#known(), may_go_on: this.#notYet() === null, ...(this.#disk?.damaged ? { damaged: true as const } : {}) } : null; }
  /** What this computer still knows of the time its old disk has forgotten. `out`: people this disk takes for some of the team, and who were put out since; going on puts them out again. `names`: who else was in; null: not known. */
  get lately(): { out: PersonId[]; names: string[] | null; /** going on gives nothing up: what is missing is still taken when it comes */ finds: boolean } { return { finds: this.writer.held && !this.#disk?.damaged && this.set.has(this.set.team) && this.#missing().length > 0 && this.#maySplit(), out: this.#outAgain().people, names: this.writer.keys.mark?.names ?? null }; }
  /** Those heard who are still in: whoever turns out to be out does not count from that moment. */
  #there(): DeviceId[] { if (!this.#heard.size) return []; const e = this.#view(), gone = this.#gone(); return [...this.#heard].filter((d) => deviceIsHere(e, d) && !gone.has(d)); }
  /** Who is in is read from here. Behind a hole nothing is judged, so for the owner's main computer from what would be true once it has gone on over it. */
  #view(): Evaluation { return this.#ahead() ?? this.set.now; }
  #ahead(): Evaluation | null {
    if (!this.#disk?.damaged || !this.writer.held || !this.set.has(this.set.team) || !this.#missing().length || !this.#maySplit()) return null;
    if (this.#foreseen?.size !== this.set.size) this.#foreseen = { size: this.set.size, now: this.#newTerm(false)?.now ?? null }; return this.#foreseen.now;
  }
  #foreseen: { size: number; now: Evaluation | null } | null = null;
  /**
   * The next term, begun before the hole (6.2), with a new number for everything after it; only made, not saved. Not `all`: only what is not a word, which is enough
   * to know who is in.
   */
  #newTerm(all: boolean, above = 0): { list: Held[]; now: Evaluation } | null {
    const s = new RecordSet(this.set.team), { me, ring } = this.author, list: Held[] = [], put = (...h: Held[]) => { list.push(...h); s.add(h); }; s.pins = this.set.pins; s.past = this.set.past; s.add(this.set, this.set.now);
    const number = (by: Identity, last?: DeviceId): boolean => { // one term, with `by` as the main computer; `last`: only as far as these keys have come in
      const h = makeStart(s, by); if (!h) return false; put(h);
      for (let items = nextItems(s, Infinity, true); items.length; items = all && !last ? nextItems(s, Infinity, true) : []) {
        if (last) { const at = items.findIndex((x) => x.rec.type === "device_add" && x.rec.new_device.device === last); if (at < 0) return false; items = items.slice(0, at + 1); }
        put(...makeOrders(s, by, all || last ? items : items.filter((x) => x.rec.type !== "change")));
      }
      return true;
    };
    try {
      if (!s.now.now.isOwners(me.id)) {
        // The keys of this computer came in behind the hole (an earlier repair took them). The ones before them bring them in again, in a term of their own. Only where
        // nobody else is left: whoever has no hole would hold that those keys are long out.
        const by = this.writer.keys.old.find((k) => s.now.now.isOwners(k.id)); if (!by || !s.now.terms.started) return null;
        // An old backup may not know the present keys at all: the ones it knows let them in once more.
        const add = s.controls.some((h) => h.rec.type === "device_add" && h.rec.new_device.device === me.id) ? null : new Author(s, ring, by).addComputer(s.now.now.owner, newDevice(me, { team: s.team, person: s.now.now.owner, act: "add", ref: by.id }));
        put(new Author(s, ring, by).assignKeeper(by.id, undefined, above)); if (add) put(add); if (!number(by, me.id) || !s.now.now.isOwners(me.id)) return null;
      }
      if (s.now.terms.started) put(new Author(s, ring, me).assignKeeper(me.id, undefined, above));
      const out = this.#signOut(s); if (!out) return null; list.push(...out);
      if (!number(me)) return null;
    } catch (e) { if (e instanceof NotAllowed) return null; throw e; } // not confirmed yet: it may name nobody
    const mine = this.#mine(), { now } = s; return list.some((h) => "device" in h.rec && h.rec.device !== me.id) && [...now.now.deviceOwner.keys()].some((d) => !mine.has(d) && deviceIsHere(now, d)) ? null : { list, now };
  }
  /** Nobody else is in the team, as far as this disk knows; this computer's own next keys are nobody else. */
  #alone(): boolean { const e = this.#view(), gone = this.#gone(), mine = this.#mine(); return ![...e.now.deviceOwner.keys()].some((d) => !mine.has(d) && !gone.has(d) && deviceIsHere(e, d)) && !this.#others(); }
  #mine(): Set<DeviceId> { const { next, old } = this.writer.keys; return new Set([this.me, ...(next ? [next.id] : []), ...old.map((k) => k.id)]); }
  /** On a damaged disk: something here is of a person whose coming in can't be read. An adding that was refused, or made by somebody who is out, says nothing. */
  #others(): boolean {
    if (!this.#disk?.damaged) return false; const e = this.#view(), gone = this.#gone(), mine = this.#mine(), out = (d: DeviceId) => gone.has(d) || e.now.goneDevices.has(d) || !deviceIsHere(e, d);
    return [...this.set].some((h) => { const r = h.rec, v = e.verdicts.get(h.id); if (r.type === "team_genesis" || r.type === "order" || v?.status === "refused") return false; return v?.code === "UNKNOWN_DEVICE" ? !mine.has(r.device) : r.type === "member_add" && !e.now.deviceOwner.has(r.devices[0].device) && !out(r.device); });
  }
  /**
   * On a colleague's damaged disk, which can begin no term: whoever is named by a removal behind the hole that somebody with the right to it signed counts as out.
   */
  #gone(): ReadonlySet<DeviceId> {
    const out = new Set(this.#putOut()); if (!this.#disk?.damaged || !this.set.has(this.set.team) || this.#ahead()) return out; const e = this.set.now, all = e.now.deviceOwner;
    for (const h of this.set.controls) {
      const r = h.rec, v = e.verdicts.get(h.id); if ((r.type !== "member_remove" && r.type !== "member_leave" && r.type !== "device_retire") || v?.status === "refused" || v?.code === "UNKNOWN_DEVICE" || v?.code === "BAD_SIGNATURE") continue;
      const by = all.get(r.device), who = r.type === "member_remove" ? r.person : r.type === "member_leave" ? by : all.get(r.old_device); if (!by || (who !== by && e.now.people.get(by)?.role === "member")) continue;
      if (r.type === "device_retire") out.add(r.old_device); else for (const [d, p] of all) if (p === who) out.add(d);
    }
    out.delete(this.me); return out;
  }
  /** Computers that were out when this one was last on, and that this disk still takes for some of the team. */
  #putOut(set = this.set): DeviceId[] { if (!this.writer.held || !set.has(set.team)) return []; const e = set.now, mine = this.#mine(); return (this.writer.keys.mark?.out ?? []).filter((d) => !mine.has(d) && deviceIsHere(e, d)); }
  /** People whose every computer was put out, and single computers of the others. */
  #outAgain(set = this.set): { people: PersonId[]; devices: DeviceId[] } {
    const out = new Set(this.#putOut(set)); if (!out.size) return { people: [], devices: [] }; const t = set.now.now, me = new Set([...this.#mine()].map((d) => t.deviceOwner.get(d)));
    const people = [...new Set([...out].map((d) => t.deviceOwner.get(d)!))].filter((p) => !me.has(p) && [...t.people.get(p)!.devices.keys()].every((d) => out.has(d)));
    return { people, devices: [...out].filter((d) => !people.includes(t.deviceOwner.get(d)!)) };
  }
  /** Whoever was put out since the backup is put out once more, before anybody is given anything. Null: this computer has no right to it. */
  #signOut(s: RecordSet): Held[] | null {
    const { people, devices } = this.#outAgain(s), a = new Author(s, this.ring, this.author.me), list: Held[] = [], put = (h: Held) => { list.push(h); s.add([h]); };
    try { for (const p of people) if (s.now.now.people.has(p)) put(a.removeMember(p)); for (const d of devices) if (deviceIsHere(s.now, d)) put(a.retire(d)); } catch (e) { if (e instanceof NotAllowed) return null; throw e; }
    return list;
  }
  /** Why its person can't go on without what is missing. Whoever is on the line may be out by now, and this disk does not know it. */
  #notYet(): NotYet | null {
    const { writer: w, set } = this, head = w.keys.mark?.head;
    if (!w.held) return "NOT_HELD"; if (this.#why !== "put back") return "OTHER_MACHINE"; if (!set.has(set.team)) return "NOBODY";
    if (this.#stuck() && !(this.#maySplit() && this.#ahead())) return "OTHERS";
    const out = this.#putOut(); if (out.length && (out.includes(set.now.terms.keeper) || ![...this.#mine()].some((d) => ["owner", "admin"].includes(set.now.now.people.get(set.now.now.deviceOwner.get(d) ?? "")?.role ?? "")))) return "OTHERS"; // it can't put them out again
    if (this.#alone()) return null; // the disk is older than the first colleague, or there is none, or all are out
    return !this.#known().length ? "NOBODY" : head && !set.has(head) ? "OTHERS" : null;
  }
  #holes: { size: number; ids: Rid[] } = { size: -1, ids: [] };
  #missing(): Rid[] {
    const { set } = this, has = (id: Rid) => set.has(id), known = missing(this.writer.keys.mark, has); if (!this.#disk?.damaged) return known;
    if (this.#holes.size !== set.size) this.#holes = { size: set.size, ids: holes(set.team, set, has) };
    return [...new Set([...known, ...this.#holes.ids])];
  }
  /** Its person said to go on over a hole, and that is not done yet. */
  #over = false;
  /** A number has nothing behind it any more, or the numbers break off: everybody stops there, and nothing after it is judged. */
  #stuck(): boolean { const { set } = this, e = set.now, { terms } = e; return !!this.#disk?.damaged && (e.judgedTo !== terms.head.n || [...set].some((h) => h.rec.type === "order" && h.rec.term === terms.term && !set.has(h.rec.prev))); }
/** Only the owner can begin a term before a hole: on the main computer, or, if nothing goes on otherwise, on another one of hers while the main computer is not there. */
  #maySplit(): boolean { const { terms, now } = this.set.now; return !terms.split && !terms.sides?.waits && (now.isOwners(this.me) || this.writer.keys.old.some((k) => now.isOwners(k.id))) && (terms.keeper === this.me || (!this.#disk?.damaged && this.#mine().has(terms.keeper)) || (!this.#heard.has(terms.keeper) && this.#stuck())); }
  async #decide(stays: boolean): Promise<void> {
    const w = this.writer, word = w.keys.mark?.word; w.held = this.#over = false; w.putBack = true; w.stays = stays;
    this.#disk = { now: this.#disk?.now ?? "", ...(word === undefined ? {} : { decided: word }), ...(stays ? { stays } : {}), ...(w.holes ? { holes: true } : {}) };
    await this.store.writeAtomic(START, canonical(this.#disk)); await this.store.commit();
    for (const p of this.peers.values()) p.told = "";
  }
  /**
   * Above which term the next one begins. It stands beside the keys before it begins, or the same old backup, put back once more, would begin the very same term with other
   * orders under the same numbers. If that place takes nothing now, it is one by chance, far above those that are noted.
   */
  async #above(): Promise<number> {
    const { mark } = this.writer.keys, on = (mark?.term ?? 0) + TERMS_ON; if (!mark || (await this.#keepMark({ ...mark, term: Math.max(on, this.set.now.terms.term) + 1 }))) return on;
    return Math.max(on, Math.min(on + 450 + Math.floor(Math.random() * 500), this.set.now.terms.term + 990));
  }
  /**
   * On over a hole. The next term and all its numbers are saved in one step, and until then this computer says and gives nothing (`held` stays): whoever was taken
   * out behind the hole would else be in again for a moment, with the keys and all. No claim of a later number by anybody holds this up: its person has decided.
   */
  async #step(): Promise<boolean> {
    const w = this.writer, mark = w.keys.mark?.word, damaged = !!this.#disk?.damaged || w.holes, term = this.#maySplit() ? this.#newTerm(true, damaged ? 0 : await this.#above()) : null; if (!term && this.#stuck()) return false;
    if (!this.#over) { this.#disk = { ...this.#disk!, ...(mark === undefined ? {} : { decided: mark }), over: true }; await this.store.writeAtomic(START, canonical(this.#disk)); await this.store.commit(); this.#over = true; w.holes = damaged; }
    if (term) await this.#save(term.list, term.now);
    if (damaged) await this.#decide(false); else { this.#over = false; w.goOn(); await this.#stamp(); } return true;
  }
  /** One of the team has given everything it has. Silence is no answer, and one that lacks what was signed here is not enough. */
  async #caughtUp(peer: DeviceId | null): Promise<void> {
    const e = this.set.now, w = this.writer;
    if (peer !== null && deviceIsHere(e, peer)) this.#heard.add(peer);
    if (!w.held || this.#why !== "put back" || this.#missing().length || this.#putOut().length || w.lacks(this.time())) return; // also not while a colleague's file names something later of this computer: only its person goes on without that
    const own = (d: DeviceId) => e.now.deviceOwner.get(d) === this.author.person;
    // What a damaged disk lacks may be the very removal of the one who is on: by itself it goes on only with the main computer or another one of its own person.
    if (this.#disk?.damaged && !w.single && e.terms.keeper !== this.me && !this.#there().some((d) => own(d) || d === e.terms.keeper)) return;
    if (w.single && w.unread) return; // the folder comes first
    if (w.keys.mark && w.single) { w.goOn(); await this.#stamp(); } // alone: nobody can have anything later
    else if (w.keys.mark ? this.#there().length : w.putBack || this.#there().some((d) => own(d) || d === e.terms.keeper)) await this.#decide(false);
  }
  /** The person decides: what is missing is lost (`held.missing`), go on without it. Null: done. Else why not; nothing has changed then. */
  goOn(): Promise<NotYet | null> {
    return this.#run(async () => {
      if (!this.writer.held && this.#lost.length) { await this.#giveUp(); return null; }
      if (!this.writer.held && this.#apart.length) { await this.#setApart([]); return null; }
      const no = this.#notYet(); if (no !== null) return no; this.writer.goWithout();
      if (this.#disk?.damaged && this.#missing().length) return (await this.#step()) ? null : "OTHERS"; // new keys also for somebody alone: whatever the old ones sign now stands behind the hole
      const { mark } = this.writer.keys, later = this.#missing().length > 0 || (!!mark?.end && !this.set.has(mark.end));
      // Somebody is there, and knows nothing of what is missing either: the same as alone. Who may not begin a term takes new keys, and the lost time is given up.
      if (this.#known().length && later && !this.#disk?.damaged && this.#maySplit() && (await this.#goAlone())) return null;
      if (this.#known().length) { const s = new RecordSet(this.set.team); s.pins = this.set.pins; s.past = this.set.past; s.add(this.set, this.set.now); const out = this.#signOut(s); if (!out) return "OTHERS"; await this.#save(out); await this.#decide(false); return null; }
      if ((later || this.#putOut().length) && this.#maySplit()) { if (!(await this.#goAlone())) return "OTHERS"; } else if (this.#putOut().length) return "OTHERS"; else { this.writer.goOn(); await this.#stamp(); } return null;
    });
  }
  // ---- alone by an old backup: the lost time (5.4) ----
  #lost: Lost[] = []; #rows: Rows[] = []; readonly #proven = new Map<Rid, Held>();
  /** Somebody may have come in after the backup, and nobody has given back yet what happened then. `missing`: how many records are known to be. */
  get open(): { missing: number; names: string[] | null; /** those of them who were on and gave all they have, and it is not enough */ gave: string[]; /** all of it is here, and the mark is no proof that nobody went since: who of these is still in? */ ask?: { person: PersonId; name: string }[]; /** all of it is here, and it can't count: this computer lost its keys then, or its person is no longer the owner */ over?: true } | null {
    if (!this.#lost.length || this.writer.held) return null; const names = this.#lost.some((l) => !l.names) ? null : [...new Set(this.#lost.flatMap((l) => l.names!))], who = [...this.#gave].map((d) => this.#nameOf(d)), gave = [...new Set(who.filter((n) => n !== null))], whole = this.#lost.filter((l) => !this.#lacks(l).ids.length), ready = whole.map((l) => this.#tryUp(l)), ask = ready.find((r) => r?.ask.length)?.ask;
    if (who.includes(null) && names?.length === 1) gave.push(names[0]!);
    return { missing: Math.max(1, new Set(this.#lost.flatMap((l) => this.#lacks(l).ids)).size), names, gave: [...new Set(gave)], ...(ask ? { ask } : {}), ...(whole.length === this.#lost.length && ready.every((r) => r === null) && !this.#lent ? { over: true as const } : {}) };
  }
  /** Her own acts in private conversations of a lost time that nobody has given back. They hold nothing up. */
  get apart(): number { return this.#apart.filter((id) => !this.set.has(id)).length; }
  #apart: Rid[] = []; #lent: DeviceId | null = null; readonly #gave = new Set<DeviceId>();
  async #setApart(ids: Rid[]): Promise<void> { this.#apart = ids; await this.store.writeAtomic(APART, canonical(ids)); await this.store.commit(); }
  async #setLent(to: DeviceId | null): Promise<void> { this.#lent = to; await this.store.writeAtomic(LENT, canonical(to === null ? {} : { to })); await this.store.commit(); }
  /** Of a computer that this disk does not know: the name in what is proven to have let it in. */
  #nameOf(d: DeviceId): string | null {
    const all = [...this.#proven.values()].map((h) => h.rec), known = this.set.has(this.set.team) ? this.set.now.now : null, add = all.find((r) => r.type === "device_add" && r.new_device.device === d), p = add?.type === "device_add" ? add.person : null;
    const m = all.find((r) => r.type === "member_add" && (r.person === p || r.devices.some((x) => x.device === d))); return m?.type === "member_add" ? m.name : known?.people.get(p ?? known.deviceOwner.get(d) ?? "")?.name ?? null;
  }
  /**
   * On with the keys she has, since the others know and can reach no other, but in a term above every one she signed: then no number stands twice for anybody. What the mark
   * says of the lost time is kept until it is here again.
   */
  async #goAlone(): Promise<boolean> {
    const { mark } = this.writer.keys, has = (id: Rid) => this.set.has(id), apart = (mark?.apart ?? []).filter((id) => !has(id)), l: Lost = { own: (mark?.own ?? []).filter((id) => !has(id) && !apart.includes(id)), ...(apart.length ? { apart } : {}), ...(mark?.end !== undefined && !has(mark.end) ? { end: mark.end } : {}), ...(mark?.names ? { names: mark.names } : {}), ...(mark?.sure ? { sure: true as const } : {}) };
    if (!this.#newTerm(false, (mark?.term ?? 0) + TERMS_ON)) return false;
    // Whoever has her words of the lost time hears her new ones too, and then a row looks whole though two stand at one place: so everybody is asked for all from here on.
    const ends = Object.fromEntries([...this.set.now.chains.rows].filter(([key]) => key.endsWith(`/${this.me}`)).map(([key, row]) => [key.slice(0, key.indexOf("/")), Math.max(...row.keys())]));
    if (!this.#rows.some((r) => r.device === this.me)) { this.#rows = [...this.#rows, { device: this.me, ends }].slice(-LOST_MAX); await this.store.writeAtomic(ROWS, canonical(this.#rows)); await this.store.commit(); }
    // Nobody else was in when this computer was last on: then nobody can come back and ask to be known.
    if ((l.own.length || l.end || apart.length) && mark?.names?.length !== 0 && !this.#lost.some((x) => x.end === l.end && x.own.join() === l.own.join())) await this.#keepLost([...this.#lost, l].slice(-LOST_MAX));
    return this.#step();
  }
  async #keepLost(list: Lost[]): Promise<void> {
    this.#lost = list; await this.store.writeAtomic(LOST, canonical(list)); await this.store.commit();
    const { mark } = this.writer.keys; if (mark) { const { open: _, ...rest } = mark; await this.#keepMark({ ...rest, ...(list.length ? { open: list } : {}) }); }
  }
  /** Its person goes on without it for good. New keys: nothing that turns up later and was signed with the old ones counts any more. */
  async #giveUp(): Promise<void> {
    const w = this.writer, { old } = w.keys; if (!w.keys.next) { const keys = { ...w.keys, next: newIdentity() }; await w.vault.save(keys); w.keys = keys; } w.putBack = true; // first: after a crash here the old keys go all the same
    for (const k of old) if (deviceIsHere(this.set.now, k.id)) await this.#save([this.author.retire(k.id, [this.me])]);
    this.#proven.clear(); this.#gave.clear(); this.#rows = []; await this.store.writeAtomic(ROWS, canonical([])); await this.#keepLost([]);
  }
  /** Down from `end`, order by order, to the line this computer stands on: what is here (`have`) and what is not (`ids`). Every id in it was named by one that is proven. */
  /** `apart`: of private conversations. Whoever was not in one can't have it, so it is asked for and not waited for. */
  #lacks(l: Lost): { ids: Rid[]; have: Held[]; orders: Held[]; apart: Rid[] } {
    const { set } = this, get = (id: Rid) => set.get(id) ?? this.#proven.get(id), on = new Set(set.now.terms.path.map((h) => h.id)), ids: Rid[] = [], apart = new Set<Rid>((l.apart ?? []).filter((id) => !get(id))), have = new Set<Held>(), orders: Held[] = [], take = (id: Rid) => { const h = get(id); if (h) have.add(h); else ids.push(id); };
    for (let id: Rid | null = l.end ?? null; id !== null && id !== set.team && !on.has(id); ) { const h = get(id); if (!h || h.rec.type !== "order") { if (!h) ids.push(id); break; } orders.unshift(h); for (const i of h.rec.items) if (i.scope === "team" || get(i.id)) take(i.id); else apart.add(i.id); id = h.rec.prev; }
    for (const id of l.own) if (!apart.has(id)) take(id); for (const id of l.apart ?? []) if (get(id)) take(id);
    return { ids: [...new Set(ids)], have: [...have], orders, apart: [...apart] };
  }
  #askable(p: Peer): boolean { return this.#lost.some((l) => this.#lacks(l).ids.some((id) => !p.asked.has(id))); }
  /** By their ids only, and also from somebody this disk does not know: he may be the very one who came in then. He is given nothing. */
  #askLost(p: Peer): Message[] {
    const all = this.#lost.map((l) => this.#lacks(l)), ids = [...new Set([...all.flatMap((x) => x.ids), ...all.flatMap((x) => x.apart)])].filter((id) => !p.asked.has(id)).slice(0, WANT_MAX_IDS); if (!ids.length) return [];
    for (const id of ids) p.asked.add(id); p.open++; p.since = this.time(); return [{ t: "want", ids }, { t: "ping" }];
  }
  /**
   * Out of what somebody sends, what is proven goes aside, and what this computer's own keys are said to have signed in that time and nothing proves is left out: a copy of the keys could have
   * made it, and whoever was put out then would leave that out.
   */
  #sift(list: AnyRecord[]): AnyRecord[] {
    if (!this.#lost.length) return list;
    const mine = this.#mine(), all = list.map((raw): { raw: AnyRecord; h: Held | null } => { try { const r = read(encode(raw), this.set.team); return { raw, h: "ok" in r ? r.ok : null }; } catch { return { raw, h: null }; } }), out = new Set<AnyRecord>();
    for (let any = true; any; ) { any = false; const want = new Set(this.#lost.flatMap((l) => { const x = this.#lacks(l); return [...x.ids, ...x.apart]; })); for (const { raw, h } of all) if (h && !out.has(raw) && want.has(h.id)) { this.#proven.set(h.id, h); out.add(raw); any = true; } }
    const named = new Set(this.#apart); for (const h of this.set) if (h.rec.type === "order") for (const i of h.rec.items) named.add(i.id); // a lost time that was taken up already may still bring what was private
    for (const { raw, h } of all) if (h && !this.set.has(h.id) && !named.has(h.id) && h.rec.type !== "change" && mine.has("keeper" in h.rec && h.rec.type === "order" ? h.rec.keeper : "device" in h.rec ? h.rec.device : "")) out.add(raw);
    return all.filter((x) => !out.has(x.raw)).map((x) => x.raw);
  }
  readonly #tries = new Map<Lost, { at: string; up: Up | null }>();
  /** The same as long as nothing new is here: it judges everything once more. */
  #tryUp(l: Lost): Up | null {
    const at = `${this.set.size} ${this.#proven.size} ${this.me}`, was = this.#tries.get(l); if (was?.at === at) return was.up;
    const up = this.#upWith(l); this.#tries.clear(); this.#tries.set(l, { at, up }); return up;
  }
  /** What it would be like with all of a lost time taken up; `out`: who is put out again in the same step. Null: it can't count. */
  #upWith(l: Lost, out: PersonId[] = []): Up | null {
    const { have, orders, apart } = this.#lacks(l), e = this.set.now, s = new RecordSet(this.set.team), list: Held[] = [], fresh = [...orders, ...have].filter((h) => !this.set.has(h.id)), mine = [...this.#mine()]; s.pins = this.set.pins; s.past = this.set.past; s.add(this.set, e); s.add(fresh);
    if (!e.now.isOwners(this.me) || e.terms.split || e.terms.sides?.waits) return null;
    if (fresh.length) { const then = l.end === undefined ? e.now : s.now.at(l.end).team; if (!mine.some((d) => then.isOwners(d) && then.deviceHere(d))) return null; } // her keys were ended in that time: this computer has no word in it
    if (!mayNumber(this.set, this.me)) return { s, fresh, list, ask: [], apart }; // another one is the main computer
    const number = (first?: Held[]) => { for (let items = first ?? nextItems(s, Infinity); items.length; items = nextItems(s, Infinity)) { const o = makeOrders(s, this.author.me, items); list.push(...o); s.add(o); if (first) return; } };
    number();
    // What she decided after the backup is newer than the lost time, though it has the lower number: her last word on who may write where is said again, never with more than either of the two gave.
    const since = new Set(e.terms.path.slice(e.terms.path.findIndex((h) => h.id === (orders[0]?.rec as Order | undefined)?.prev) + 1).flatMap((h) => (h.rec as Order).items.map((i) => i.id))), said = (type: string, from: Iterable<Held>) => [...from].flatMap((h) => (h.rec.type === type ? [h.rec] : []));
    const newer = [...this.set.controls].filter((h) => since.has(h.id)), a = new Author(s, this.ring, this.author.me), again: Held[] = [], put = (h: Held) => { again.push(h); list.push(h); s.add([h]); };
    for (const doc of new Set(said("acl_set", newer).map((r) => (r as AclSet).doc))) if (said("acl_set", fresh).some((r) => (r as AclSet).doc === doc)) { const x = e.now.docs.get(doc)!.acls.at(-1)!.acl, y = s.now.now.docs.get(doc)!.acls.at(-1)!.acl, acl = stricter(x, y, this.author.person); if (b64e(canonical(acl)) !== b64e(canonical(y))) put(a.setAcl(doc, acl)); }
    if (said("standby_set", newer).length && said("standby_set", fresh).length && e.now.standby && e.now.standby !== s.now.now.standby && deviceIsHere(s.now, e.now.standby)) put(a.make("standby_set", { standby: e.now.standby }));
    // Whoever stands beside the keys as out, or is named as out now, goes in the very step that would bring them in.
    const known = new Set(this.writer.keys.mark?.out), t = s.now.now, came = [...t.people.values()].filter((p) => p.person !== t.owner && [...p.devices.keys()].some((d) => !e.now.deviceOwner.has(d) && deviceIsHere(s.now, d)));
    for (const p of [...t.people.values()]) if (p.person !== t.owner && (out.includes(p.person) || (p.devices.size && [...p.devices.keys()].every((d) => known.has(d))))) put(a.removeMember(p.person));
    for (const d of known) if (!mine.includes(d) && deviceIsHere(s.now, d)) put(a.retire(d));
    if (again.length) number(again);
    const { terms, now } = s.now; if (terms.keeper !== this.me || terms.split || terms.sides?.waits || terms.stopped || !now.deviceHere(this.me)) return null;
    return { s, fresh, list, ask: l.sure ? [] : came.filter((p) => personIsHere(s.now, p.person)).map((p) => ({ person: p.person, name: p.name })), apart };
  }
  /** Is a lost time here again as a whole, everything in it gets its number now, in its old sequence and in one step: a removal of then comes with the admission it ended. */
  async #takeUp(still: PersonId[] | null = null): Promise<boolean> {
    const e = this.set.now, w = this.writer; if (w.held) return false; let at: { l: Lost; up: Up } | null = null;
    for (const l of this.#lost) { if (this.#lacks(l).ids.length) continue; let up = this.#tryUp(l); if (!up) continue; if (up.ask.length) { if (!still) continue; up = this.#upWith(l, up.ask.map((p) => p.person).filter((p) => !still.includes(p))); if (!up) continue; } at = { l, up }; break; }
    if (!mayNumber(this.set, this.me)) {
      // Only the main computer gives numbers. If that is another one by now, the owner's computer becomes it for this one step and gives it back.
      const { keeper } = e.terms; if (keeper === this.me) return false; if (!at) { if (this.#lent) await this.#setLent(null); return false; }
      if (!e.terms.started) return false; await this.#setLent(keeper); await this.#save([this.author.assignKeeper(this.me)]); return true;
    }
    if (!at) { const to = this.#lent; if (!to || w.putBack) return false; if (to !== this.me && deviceIsHere(e, to)) await this.#save([this.author.assignKeeper(to)]); await this.#setLent(null); return true; }
    const { l, up: { s, fresh, list, apart } } = at, own = new Set([...l.own, ...(l.apart ?? [])]);
    await w.cameBack(fresh, this.#lost.length > 1); await this.#save([...fresh, ...list], s.now); for (const h of fresh) this.#proven.delete(h.id);
    const gone = apart.filter((id) => own.has(id)); if (gone.length) await this.#setApart([...new Set([...this.#apart, ...gone])].slice(-OWN_MAX));
    this.#gave.clear(); await this.#keepLost(this.#lost.filter((x) => x !== l)); for (const p of this.peers.values()) { p.asked.clear(); p.told = ""; p.again = true; }
    return true;
  }
  /** Its person says who of `open.ask` is still in. Everybody else named there is put out in the same step. */
  stillIn(people: PersonId[]): Promise<void> { return this.#run(async () => { await this.#takeUp(people); }); }
  /** This is another machine. `stays`: the computer it was copied from is still in use, so this one joins beside it; else it takes its place. */
  moveIn(stays: boolean): Promise<void> {
    return this.#run(async () => {
      if (!this.writer.held || this.#why !== "other machine") return;
      if (stays) { await this.#decide(true); return; }
      const { mark: m, ...keys } = this.writer.keys, here = this.writer.vault.machine?.(), mark = { ...m!, machine: here === undefined ? undefined : machineMark(here) } as Mark; // the keys live here now; the disk may be older than they are
      this.writer.keys = { ...keys, mark }; await this.writer.vault.save(this.writer.keys); this.#why = "put back"; await this.#caughtUp(null);
    });
  }
  /** A new word, and what is signed and known now: at the start, at the end and once an hour. */
  async #stamp(): Promise<void> {
    const w = this.writer; if (w.held || w.putBack) return;
    const old = w.keys.mark, put = async (s: StartWord) => { this.#disk = s; await this.store.writeAtomic(START, canonical(s)); await this.store.commit(); };
    if (old && !this.#noted && this.#disk?.next === old.word) { if (await this.#keepMark(old)) await put({ now: old.word }); return; } // the last one is not known to be saved: the same again, since it may be there after all
    this.#stamped = this.time(); this.#ordered = this.#moved = false;
    const word = randomId(), here = w.vault.machine?.(), terms = this.set.has(this.set.team) ? this.set.now.terms : null, last = terms && (terms.keeper === this.me ? terms.path.findLast((h) => [...this.reports].some(([d, r]) => d !== this.me && reportedNumber(this.set, r, (h.rec as Order).n))) : terms.path.at(-1));
    const machine = here === undefined ? undefined : old?.machine && isHere(old, here) ? old.machine : machineMark(here), own = this.set.controls.filter((h) => "device" in h.rec && h.rec.device === this.me).map((h) => h.id).slice(-OWN_MAX), end = terms?.path.findLast((h) => this.#saysWho(h));
    await put({ now: old?.word ?? "", next: word });
    if (await this.#keepMark({ word, own, ...this.#apartOf(own), head: last?.id ?? (old?.head && this.set.has(old.head) ? old.head : null), /* one that is not here belongs to a lost time */  ...(end ? { end: end.id } : {}), ...(terms ? { sure: true as const, term: Math.max(terms.term, old?.term ?? 0), ...this.#standing(this.set.now) } : {}), ...(this.#lost.length ? { open: this.#lost } : {}), ...(machine ? { machine } : {}) })) await put({ now: word });
  }
  #apartOf(own: Rid[], fresh: Held[] = []): { apart: Rid[] } { const apart = own.slice(-OWN_MAX).filter((id) => { const h = this.set.get(id) ?? fresh.find((x) => x.id === id); return h ? h.scope !== "team" : !!this.writer.keys.mark?.apart?.includes(id); }); return { apart }; }
  /** Does this order number more than words? */
  #saysWho(h: Held, fresh: Held[] = []): boolean { return (h.rec as Order).items.some((i) => i.scope === "team" && (this.set.get(i.id) ?? fresh.find((x) => x.id === i.id))?.rec.type !== "change"); }
  /** Who is out and who is in, for the mark. */
  #standing(e: Evaluation): { out: DeviceId[]; names: string[] } {
    const mine = this.#mine(), t = e.now, me = this.author.person;
    // The last who went come last, and whoever an old disk no longer knows at all is still out.
    const gone = [...t.goneDevices.keys(), ...[...t.gonePeople.values()].flatMap((g) => [...g.was.devices.keys()]), ...t.deviceOwner.keys()], out = new Set([...(this.writer.keys.mark?.out ?? []), ...gone].filter((d) => !mine.has(d) && !deviceIsHere(e, d)));
    return { out: [...out].slice(-OUT_MAX), names: [...t.people.values()].filter((p) => p.person !== me && personIsHere(e, p.person)).map((p) => p.name).slice(0, NAMES_MAX) };
  }
  /** The mark that lies there says `sure`, or may say so. */ #sureThere = false; /** came in since the last whole mark: whoever puts an older backup back is asked for them by name anyway */ readonly #came = new Set<DeviceId>(); #moved = false; #insist: { who: string; at: number } | null = null;
  /**
   * Whoever this computer's person puts out stands beside the keys before it is done. If the place for them does not take that, its person
   * hears it first: an old backup could let that person in again. Asked for once more, it is done all the same.
   */
  async #noteOut(ids: DeviceId[]): Promise<void> {
    const w = this.writer, { mark } = w.keys, mine = this.#mine(), who = ids.filter((d) => !mine.has(d)); if (!mark || w.held || w.putBack || !who.length) return;
    const { sure: _, ...rest } = mark, key = who.join(); await this.#keepMark({ ...rest, out: [...new Set([...(mark.out ?? []).filter((d) => !who.includes(d)), ...who])].slice(-OUT_MAX) });
    if (this.#noted || (!this.#sureThere && who.every((d) => this.#came.has(d)))) return; const now = this.time(); if (this.#insist?.who === key && now - this.#insist.at < INSIST) return; this.#insist = { who: key, at: now }; throw new NotNoted();
  }
  #outOf(list: Held[]): DeviceId[] { const { people } = this.set.now.now; return list.flatMap(({ rec: r }) => (r.type === "member_remove" ? [...(people.get(r.person)?.devices.keys() ?? [])] : r.type === "device_retire" ? [r.old_device] : [])); }
  #tried = 0; #end: Rid | null = null; #due = false; #ended = -1000;
  /** Since somebody came or went, it is no proof any more that nobody else did. The next full mark is. */
  #marked(mark: Mark): Mark { if (!this.#moved) return mark; const { sure: _, ...rest } = mark; return rest; }
  #newEnd(e: Evaluation): Partial<Mark> { const end = this.#end; this.#end = null; this.#due = false; this.#ended = this.time(); return { ...(end === null ? {} : { end }), term: Math.max(this.writer.keys.mark?.term ?? 0, e.terms.term), ...this.#standing(e) }; }
  /** The place for the keys may be locked, or not answer. Nobody's writing waits for that: the older mark is right too, only weaker. Tried again a minute later. */
  async #keepMark(mark: Mark): Promise<boolean> {
    const w = this.writer; w.keys = { ...w.keys, mark }; this.#tried = this.time(); let timer: ReturnType<typeof setTimeout>;
    if (mark.sure) { this.#sureThere = true; if (!this.#moved) this.#came.clear(); }
    this.#noted = await Promise.race([w.vault.save(w.keys).then(() => true, () => false), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), 1500); })]); clearTimeout(timer!); if (this.#noted && !mark.sure) this.#sureThere = false;
    return this.#noted;
  }

  // ---- the disk ----
  /** Nothing is in `set`, and so nothing is sent or reported, before this commit returned. */
  async #save(list: Held[], seen: ReturnType<typeof takeIn>["seen"] = null): Promise<void> {
    const fresh = list.filter((h) => !this.set.has(h.id));
    if (!fresh.length) return;
    for (const h of fresh) this.store.append(encode(h.rec));
    const pin = this.#pin;
    if (pin !== null && pin !== this.#pinned) { await this.store.writeAtomic(PIN, canonical({ id: pin, ...this.#past })); this.#pinned = pin; } // the store writes both at once, so the next line costs nothing then
    await this.store.commit();
    this.#entries += fresh.length;
    // What was signed here is noted beside the keys before anyone is sent it, and after it is on the disk: a crash in between is no alarm.
    const signed = fresh.filter((h) => h.rec.type !== "order" && h.rec.type !== "change" && "device" in h.rec && h.rec.device === this.me).map((h) => h.id), mark = this.writer?.keys.mark;
    // An order that says who is in or what they may do is noted too, and who came or went, but not more than once a second, and not while the place for the keys does not answer: nothing waits for it. `tick` brings what was left over.
    const end = fresh.findLast((h) => h.rec.type === "order" && h.rec.keeper === this.me && this.#saysWho(h, fresh)); if (end) this.#end = end.id;
    for (const { rec: r } of fresh) if (r.type === "member_add") for (const d of r.devices) this.#came.add(d.device); const who = fresh.some((h) => WHO.has(h.rec.type)); if (who) this.#moved = true; if (end || who) this.#due = true;
    if (mark && !this.writer.held && !this.writer.putBack && (signed.length || (this.#due && this.#noted && this.time() - this.#ended >= 1000))) { seen ??= this.set.tryWith(fresh); await this.#keepMark({ ...this.#marked(mark), own: [...mark.own, ...signed].slice(-OWN_MAX), ...this.#apartOf([...mark.own, ...signed], fresh), ...this.#newEnd(seen) }); }
    this.set.add(fresh, seen);
    if (this.#pin === null || !this.writer || (this.writer.settled && !this.writer.held)) { // not while this disk may be an old one
      const { terms } = this.set.now, was = this.#pin;
      // A later term cut back: what stood on the old line was judged here, and goes on speaking against a change of the owner (6.3).
      if (was !== null && was !== terms.head.id && was !== this.set.team && terms.pathTo(was).length && !terms.path.some((h) => h.id === was)) this.#past = { ...this.#past, stood: [...this.#past.stood, was].slice(-50) };
      this.#pin = terms.head.id;
    }
    this.#learn(fresh);
    this.onSaved?.(fresh);
  }
  /**
   * The last order this computer has judged. If the main computer contradicts itself, it stays on the history that holds this one, so
   * nothing that was true here is taken back (CONTRACT 4.3). It goes to the disk with the next records. What this computer itself has
   * signed comes before it, since a disk can be put back; then the person's other computers; then whoever let this one in.
   */
  #pin: Rid | null = null; #pinned: Rid | null = null;
  #past: { stood: Rid[]; declined: Rid[] } = { stood: [], declined: [] };
  /** Its person says which of two sides is theirs: this computer stands at the end of it from now on. It can be taken back by choosing the other. */
  choose(tip: Rid): Promise<void> {
    return this.#run(async () => {
      const { sides, pathTo } = this.set.now.terms, way = sides?.ways.find((x) => x.tip === tip);
      if (!sides || !way) throw new Error("no such side");
      const on = new Set(pathTo(tip).map((h) => h.id));
      this.#past = { stood: this.#past.stood.filter((x) => on.has(x)), declined: [...this.#past.declined.filter((x) => !on.has(x)), ...sides.ways.filter((x) => x !== way && x.first && !on.has(x.first)).map((x) => x.first)].slice(-50) };
      this.#pin = tip;
      await this.store.writeAtomic(PIN, canonical({ id: tip, ...this.#past })); await this.store.commit(); this.#pinned = tip;
      this.set.again(); this.#learn(this.set.controls);
      for (const p of this.peers.values()) { p.asked.clear(); p.told = ""; }
    });
  }
  #pins(): Rid[] {
    const mine = new Map<Rid, number>(), others = new Map<Rid, number>(), letIn: Rid[] = [], { me } = this;
    let person: PersonId | undefined; // from the records themselves: asking the evaluation would ask for this
    const own = new Set<DeviceId>(), good = (h: Held) => !!h.checked || !!h.signedBy?.ok;
    for (const { rec: r } of this.set.controls) {
      if (r.type === "team_genesis" && r.owner.device === me) person = r.owner.person;
      else if ((r.type === "member_add" && r.devices.some((d) => d.device === me)) || ((r.type === "device_add" || r.type === "owner_return") && r.new_device.device === me)) { person = r.person; letIn.push(r.last); }
    }
    // The person's own computers: the first one, and those added by one of them. What someone else let in speaks for nobody here, and the name in
    // a record proves nothing: the computer that signed it decides.
    if (person !== undefined) own.add(person);
    for (let more = true; more;) { more = false; for (const h of this.set.controls) { const r = h.rec; if (((r.type === "device_add" && r.invite_id === undefined && own.has(r.device)) || (r.type === "owner_return" && r.device === me)) && r.person === person && good(h) && !own.has(r.new_device.device)) { own.add(r.new_device.device); more = true; } } }
    for (const h of this.set) {
      const r = h.rec;
      if (r.type === "team_genesis" || r.type === "order") continue;
      if (r.device === me || (own.has(r.device) && good(h))) { const o = this.set.get(r.last); if (o?.rec.type === "order") (r.device === me ? mine : others).set(r.last, o.rec.n); }
    }
    const newest = (m: Map<Rid, number>) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
    return [...(this.#pin ? [this.#pin] : []), ...newest(mine), ...newest(others), ...letIn];
  }
  #learn(list: Iterable<Held>): void {
    const e = this.set.now, judged = (h: Held) => ["accepted", "now"].includes(e.verdicts.get(h.id)?.status ?? "");
    this.#later = [...this.#later, ...list].filter((h) => !this.ring.learn(h, judged(h)));
  }
  /** After this, opening trusts what is in the store now. Call it now and then, and before closing. */
  async markChecked(): Promise<void> { await this.#run(async () => { void this.set.now; await this.#stamp(); await this.store.writeAtomic(CHECKED, canonical({ n: this.#entries })); if (this.#pin !== null && this.#pin !== this.#pinned) { await this.store.writeAtomic(PIN, canonical({ id: this.#pin })); this.#pinned = this.#pin; } }); }
  #run<T>(f: () => Promise<T>): Promise<T> { const p = this.#queue.then(f); this.#queue = p.catch(() => {}); return p; }

  // ---- what the person does ----
  /** Records of the author's side, saved before they are returned. */
  act(f: (a: Author) => Held | Held[]): Promise<Held[]> { return this.#run(async () => { const list = [f(this.author)].flat(); await this.#noteOut(this.#outOf(list)); await this.#save(list); for (const h of list) if (h.rec.type === "scope_create") this.writer.made(h.rec.scope); return list; }); }
  write(w: Word): Promise<Held | null> { return this.#run(() => this.writer.write(w)); }
  /** Typed text that has to be typed again in a session of this computer's present keys, and the answer to it. */
  get redo(): Redo[] { return this.writer.redo; }
  redone(ids: Rid[], words: Word[]): Promise<void> { return this.#run(() => this.writer.redone(ids, words)); }
  /** What a screen may say about a change (6.5). Text that waits to be typed again is on this disk and nowhere else that counts. */
  status(id: Rid): Status { return this.writer.redoing(id) || this.writer.unsettled.some((h) => h.id === id) ? { status: { word: "Saved here" } } : statusOf(this.set, this.me, this.reports, id); }
  /** Words that are saved here and not signed yet: shown like any others, as "Saved here". */
  pending(): { doc: DocId; scope: ScopeId; kind: ChangeKind; content: Uint8Array; ai?: { name: string } }[] { 
    const old = this.writer.unsettled.flatMap((h) => { const { doc, scope, kind, ai } = h.rec as Change, content = this.read(h); return typeof content === "string" ? [] : [{ doc, scope, kind, content, ...(ai ? { ai } : {}) }]; });
    return [...old, ...this.writer.waiting.map(({ doc, scope, kind, content, ai }) => ({ doc, scope, kind, content: b64d(content), ...(ai ? { ai } : {}) }))];
  }
  /** A document's title. The record does not say which of the scope's keys closed it, so each one held here is tried, the newest first. */
  title(doc: DocId): string | "NO_KEY" {
    const e = this.set.now;
    for (const h of this.set.controls) {
      const r = h.rec;
      if (r.type !== "doc_create" || r.doc !== doc || !["accepted", "now"].includes(e.verdicts.get(h.id)!.status)) continue;
      const kids = e.now.scopes.get(r.scope)?.keys ?? [];
      for (const k of this.ring.keysOf(r.scope)) {
        const t = this.ring.layer.decrypt({ team: this.set.team, scope: r.scope, epoch: kids.indexOf(k.kid) + 1 || k.epoch, kid: k.kid, doc, device: r.device, dseq: 0 }, k.key, r.title_ct);
        if (t) return new TextDecoder().decode(t);
      }
    }
    return "NO_KEY";
  }
  /** A change's content, or why not. */
  read(h: Held): Uint8Array | "NO_KEY" | "DECRYPT_FAILED" {
    const c = h.rec;
    if (c.type !== "change") throw new Error("not a change");
    const k = this.ring.get(c.scope, c.kid);
    return k ? (this.ring.layer.decrypt(c, k.key, c.ct) ?? "DECRYPT_FAILED") : "NO_KEY";
  }

  // ---- what LiOS does by itself ----
  /** Everything that is due: words that waited, new keys, numbers. True if anything was written. */
  tick(): Promise<boolean> {
    return this.#run(async () => {
      if (!this.set.has(this.set.team)) return false;
      if (this.writer.held) { if (this.#over) await this.#step(); else await this.#caughtUp(null); if (this.writer.held) return false; }
      const was = this.me;
      if (this.#noted ? this.time() - this.#stamped >= (this.#ordered ? BUSY : HOUR) : this.time() - this.#tried >= 60_000) await this.#stamp();
      // The mark did not tell that this disk is an old one, but the folder does, and nobody has given back what is missing: from here on it is treated as every other old disk.
      const lacks = this.writer.lacks(this.time()); if (lacks && this.time() - lacks.since >= HOUR) { this.writer.held = true; this.#why = "put back"; return false; }
      if (this.set.now.terms.sides?.waits) return (await this.writer.flush()).length > 0; // it signs nothing by itself (6.3)
      for (const d of this.writer.overdue(this.time())) { const p = this.peers.get(d); if (p) p.strikes++; }
      if (this.#due && this.#noted && this.time() - this.#ended >= 1000 && !this.writer.putBack && this.writer.keys.mark) await this.#keepMark({ ...this.#marked(this.writer.keys.mark), ...this.#newEnd(this.set.now) });
      if ((this.#lost.length || this.#lent) && (await this.#takeUp())) return true;
      let any = await this.writer.renew((n) => this.#alone() || [...this.reports].some(([d, heads]) => d !== this.me && deviceIsHere(this.set.now, d) && reportedNumber(this.set, heads, n)));
      if (this.me !== was) await this.#stamp(); // new keys: a new mark
      if (this.writer.stays) return any; // with the keys of a computer that goes on elsewhere
      if (this.#mayStart()) { const h = makeStart(this.set, this.author.me); if (h) { await this.#save([h]); any = true; } }
      any = (await this.#number()) || any;
      for (let i = 0; i < 50; i++) { const h = this.author.chore(new Set(this.peers.keys())); if (!h) break; await this.#save([h]); any = true; }
      for (const [d, p] of this.peers) for (let i = 0; i < LACKS_MAX; i++) { const h = this.author.handAgain(d, p.lacks); if (!h) break; await this.#save([h]); any = true; }
      for (const scope of new Set(this.writer.waiting.map((w) => w.scope))) { const h = this.author.speakUp(scope); if (h) { await this.#save([h]); any = true; } }
      any = (await this.writer.flush()).length > 0 || any;
      return (await this.#number()) || any;
    });
  }
  async #number(): Promise<boolean> {
    if (!mayNumber(this.set, this.me) || !this.writer.mayNumber()) return false;
    // The record of this computer's own new keys gets no number before somebody has the record itself: a number alone would leave them strangers.
    const { putBack, keys } = this.writer, has = (id: Rid) => [...this.reports].some(([d, r]) => d !== this.me && deviceIsHere(this.set.now, d) && r.loose.includes(id));
    const items = nextItems(this.set).filter((h) => !(putBack && h.rec.type === "device_add" && h.rec.new_device.device === keys.next?.id) || has(h.id) || this.#alone());
    if (!items.length) return false;
    await this.#save([makeOrder(this.set, this.author.me, items)]); this.#ordered = true;
    return true;
  }
  /** A new keeper first takes over what the others here have (CONTRACT 6.2). */
  #mayStart(): boolean {
    const { terms } = this.set.now;
    if (terms.keeper !== this.me || terms.started) return false;
    const now = this.time();
    if (this.#collecting.term !== terms.term) { this.#collecting = { term: terms.term, since: now }; for (const p of this.peers.values()) { p.heads = null; p.again = true; p.since = now; } }
    // Whoever says nothing for ten seconds, or keeps the others waiting for a minute, is not waited for: what only they have comes later.
    const late = [...this.peers].filter(([d, p]) => (!p.heads || p.open) && deviceIsHere(this.set.now, d));
    if (late.some(([, p]) => now - p.since < PATIENCE) && now - this.#collecting.since < 6 * PATIENCE) return false;
    this.startedWithout = late.map(([d]) => d);
    return true;
  }
  /** Starts the term now. `before`: undo that order and all after it. */
  takeOver(before?: Rid, on?: Rid): Promise<boolean> { return this.#run(async () => { const h = this.writer.held ? null : makeStart(this.set, this.author.me, before, on); if (h) await this.#save([h]); return !!h; }); }

  /**
   * The owner's way out when the numbers have stopped or a key was misused, all in one: ends that key, makes this computer the main one, and
   * goes on from the last good order (`before`: undo that order and all after it). Everything written meanwhile then gets its number.
   */
  repair(o: { end?: { recovery: string } | { device: DeviceId }; before?: Rid; rescue?: Identity } = {}): Promise<Held[]> {
    return this.#run(async () => {
      const done: Held[] = [], save = async (h: Held) => { done.push(h); await this.#save([h]); }, { terms } = this.set.now, { end } = o; if (end && "device" in end) await this.#noteOut([end.device]);
      // Behind what a cut undoes the owner does not stand either.
      const at = o.before === undefined ? -1 : terms.path.findIndex((h) => h.id === o.before), kept = new Set((at < 0 ? terms.path : terms.path.slice(0, at)).map((h) => (h.rec as Order).term));
      const stands = (list: Rid[]) => list.filter((id) => kept.has((this.set.get(id)!.rec as KeeperAssign).term));
      if (end && "recovery" in end && !this.set.now.now.dropped.has(end.recovery)) await save(this.author.dropTrusted(end.recovery, stands(this.author.assignsBy(end))));
      const stood = end && "device" in end ? stands(this.author.assignsBy(end)) : [];
      await save(this.author.assignKeeper(this.me, o.rescue));
      if (end && "device" in end && this.set.now.now.deviceOwner.has(end.device)) await save(this.author.retire(end.device, [], stood));
      const start = makeStart(this.set, this.author.me, o.before);
      if (start) await save(start);
      return done;
    });
  }

  // ---- others ----
  connect(peer: DeviceId): Message[] {
    this.peers.set(peer, { heads: null, asked: new Set(), strikes: 0, told: "", lacks: [], open: 0, since: this.time(), got: false, again: false, guest: false });
    const heads = this.#headsFor(peer);
    this.peers.get(peer)!.told = b64e(canonical(heads));
    const hello: Message = { t: "hello", team: this.set.team, device: this.me, term: this.set.has(this.set.team) ? this.set.now.terms.term : 0, heads };
    if (!this.returning) return [hello];
    const body = { team: this.set.team, recovery: this.returning.sign.pub, devices: [newDevice(this.author.me, { team: this.set.team, person: "", act: "return", ref: peer })], to: peer };
    return [{ t: "return", ...body, sig: proveReturn(body, this.returning.sign) }, hello];
  }
  /** At once, since the same computer may be connected again before anything queued has run. */
  disconnect(peer: DeviceId): Promise<unknown> {
    this.peers.delete(peer); this.writer.drop(peer);
    const ended = this.desk.gone(peer);
    return this.#run(() => this.#attempt(ended));
  }
  /** An old disk may take somebody for one of the team who is out by now, so it passes nothing on, and says that it has nothing, until it has caught up. */
  #headsFor(peer: DeviceId): Heads { return this.set.has(this.set.team) && !this.writer.held ? headsFor(this.set, peer, this.peers.get(peer)?.guest) : { orders: { term: 0, n: 0, id: this.set.team }, seqs: {}, loose: [] }; }
  /** What changed here since this peer was told, or null. */
  news(peer: DeviceId): Message | null {
    const p = this.peers.get(peer), heads = p && this.#headsFor(peer), text = heads && b64e(canonical(heads));
    if (!p || !heads || !text || (text === p.told && !p.again)) return null;
    p.told = text;
    if (!p.again) return this.#have(heads);
    p.again = false;
    return { t: "hello", team: this.set.team, device: this.me, term: this.set.now.terms.term, heads };
  }
  /** Our word that someone is out proves nothing, so the records that say so go first. */
  #goodbye(peer: DeviceId, heads: Heads | null): Message[] {
    const list = heads ? farewell(this.set, peer, heads) : [];
    return [...(list.length ? [{ t: "records", list } as const] : []), { t: "bye", reason: this.set.now.now.deviceOwner.has(peer) ? "removed" : "not a member" }];
  }
  /** For somebody on the line who has turned out to be out: said at once, since under new keys this computer would be a stranger to him. */
  goodbye(peer: DeviceId): Message[] { const heads = this.peers.get(peer)?.heads; return heads && this.set.has(this.set.team) && !this.writer.held && !isHeard(this.set.now, peer) && this.set.now.now.deviceOwner.has(peer) ? this.#goodbye(peer, heads) : []; }
  #have(heads: Heads): Message { const lacks = this.author.lacks(); return { t: "have", heads, ...(lacks.length ? { lacks } : {}) }; }
  /** Answers to send back. `bye` as the last one means: close. */
  receive(peer: DeviceId, m: Message): Promise<Message[]> {
    const p = this.peers.get(peer); // the line it came on: by its turn that one may be over and a new one up, and an old goodbye must not end the new
    return this.#run(async () => {
      const here = this.set.has(this.set.team);
      if (!p || this.peers.get(peer) !== p) return [];
      if (!isMessage(m)) {
        this.refusals.push({ code: "MALFORMED", from: peer });
        return here && isHeard(this.set.now, peer) ? this.#strike(peer, p, 1) : this.#strike(peer, p, STRIKES_TO_CLOSE);
      }
      if (m.t === "ping") return [{ t: "pong" }];
      if (m.t === "bye") { if (this.returning && m.reason === "not the owner") this.notOwner = true; this.peers.delete(peer); this.writer.drop(peer); return []; }
      if (m.t === "pong") { p.open = Math.max(0, p.open - 1);
        if (!here) return [];
        // An answer stops at 4 MiB. If it brought anything, what is still missing is asked for again; if not, it will not come.
        if (this.#lost.length && !p.open && p.asked.size && !this.set.now.now.deviceHere(peer) && !this.#askable(p)) this.#gave.add(peer);
        if (!p.open && p.got) { p.got = p.rows = false; p.asked.clear(); }
        return [...this.#ask(p), ...(await this.#compare(peer, p))];
      }
      if (m.t === "return" && here && deviceIsHere(this.set.now, peer)) return []; // back already, and not sure that anybody has heard it
      if (m.t === "return" && here) { p.guest = this.#mayReturn(peer, m); return p.guest ? [this.#have(this.#headsFor(peer))] /* the host greets no stranger, so nobody has told what there is */ : [{ t: "bye", reason: "not the owner" }]; }
      if (here && !p.guest && !isHeard(this.set.now, peer) && (m.t === "join" || m.t === "sas")) return this.desk.receive(peer, m, this.time()) ?? [{ t: "bye", reason: "unexpected" }];
      // Somebody this disk does not know, while a lost time is open: he may have come in then.
      if (here && !p.guest && this.#lost.length && !this.writer.held && !this.set.now.now.deviceOwner.has(peer) && deviceIsHere(this.set.now, this.me)) {
        if (m.t === "hello" && m.team !== this.set.team) return [{ t: "bye", reason: "another team" }];
        if (m.t === "records") this.#sift(m.list); return m.t === "hello" || m.t === "have" || m.t === "records" ? this.#askLost(p) : [];
      }
      // A damaged disk may lack the very record that let this one in: it listens, says and gives nothing (`held`), and each record is judged by itself.
      if (here && !p.guest && !isHeard(this.set.now, peer) && deviceIsHere(this.set.now, this.me) && !(this.writer.held && this.#disk?.damaged && !this.set.now.now.deviceOwner.has(peer))) {
        return this.#goodbye(peer, m.t === "hello" || m.t === "have" ? m.heads : null);
      }
      if (m.t === "hello" && m.team !== this.set.team) return [{ t: "bye", reason: "another team" }];
      if (m.t === "hello" || m.t === "have") {
        const asksAgain = m.t === "hello" && p.heads !== null;
        p.heads = m.heads; p.asked.clear(); if (!here || p.guest || isHeard(this.set.now, peer) || !deviceIsHere(this.set.now, this.me)) this.reports.set(peer, m.heads);
        if (!here) { p.open++; return [{ t: "want", ids: [this.set.team] }, { t: "ping" }]; }
        if (m.t === "have") p.lacks = m.lacks ?? [];
        const mine: Message[] = asksAgain ? [this.#have(this.#headsFor(peer))] : [];
        return [...mine, ...this.#askLost(p), ...this.#ask(p), ...(await this.#compare(peer, p))];
      }
      if (m.t === "want") return here && !this.writer.held ? answer(this.set, peer, m, p.guest) : [];
      if (m.t !== "records") return [];
      return this.#take(peer, p, m.list);
    });
  }
  #ask(p: Peer): Message[] {
    const w = p.heads && wantsFrom(this.set, this.me, p.heads, p.asked, this.#aside), on = p.heads !== null && p.heads.orders.id === this.set.now.terms.head.id /* he follows this very line by now: before that he may hold this computer for a stranger and answer nothing */, rows = !on || p.rows ? [] : this.#rows.flatMap(({ device, ends }) => Object.keys(p.heads!.seqs).map((scope) => ({ scope, device, from: (Object.hasOwn(ends, scope) ? ends[scope]! : 0) + 1, to: 2 ** 31 }))).slice(0, 100);
    if (on) p.rows = true; if (!w && !rows.length) return []; p.open++; p.since = this.time(); return [...(w ? [w] : []), ...(rows.length ? [{ t: "want", seqs: rows } as const] : []), { t: "ping" }];
  }
  async #compare(peer: DeviceId, p: Peer): Promise<Message[]> {
    if (p.heads && !p.open) await this.#caughtUp(peer);
    if (!p.heads || !this.writer.compare(peer, p.heads, !p.open, this.time())) return [];
    this.refusals.push({ code: "MALFORMED", from: peer });
    return this.#strike(peer, p, 1);
  }
  #strike(peer: DeviceId, p: Peer, n: number): Message[] {
    p.strikes += n;
    if (p.strikes < STRIKES_TO_CLOSE) return [];
    this.peers.delete(peer); this.writer.drop(peer);
    return [{ t: "bye", reason: "wrong records" }];
  }
  async #take(peer: DeviceId, p: Peer, list: AnyRecord[]): Promise<Message[]> {
    if (!this.set.has(this.set.team)) {
      const g = list.find((r) => r.type === "team_genesis"), r = g && read(encode(g), this.set.team); // its id is the team's
      if (!r || !("ok" in r)) return [];
      await this.#save([r.ok]);
    }
    const t = takeIn(this.set, this.me, this.#sift(list), this.#aside);
    if (this.#disk?.damaged && this.writer.held && t.fresh.length && !isHeard(this.set.now, peer)) { const seen = t.seen ?? this.set.now, good = t.fresh.filter((h) => seen.verdicts.get(h.id)?.status !== "refused"); if (good.length < t.fresh.length) { t.fresh = good; t.seen = null; } } // from somebody unknown nothing is kept that counts for nothing
    for (const r of t.refused) this.refusals.push({ code: r.code, id: r.id, from: peer });
    if (this.refusals.length > 1000) this.refusals.splice(0, this.refusals.length - 1000);
    if (t.fresh.length) { p.since = this.time(); p.got = true; }
    // Signed with this very key, and not on this disk: the disk was put back. Nothing less proves it (5.4).
    await this.writer.cameBack(t.fresh);
    await this.#save(t.fresh, t.seen);
    const bye = this.#strike(peer, p, t.strikes);
    return bye.length ? bye : [...this.#ask(p), ...(await this.#compare(peer, p))];
  }

  // ---- the shared folder (8.2, src/app/folder-core.ts): no line, and nobody behind it ----
  /** Records out of files; what became of each. "left": not kept, since it is by somebody who is out and has no number; it is to be shown again once `numbered` names it. Each stands by its own signature, so nobody gets strikes. "waiting": what it needs is not here yet, so it is to be shown again; also what only a newer LiOS can read. */
  takeFromFolder(list: Uint8Array[]): Promise<("new" | "had" | "waiting" | "refused" | "left")[]> {
    return this.#run(async () => {
      const { set } = this, all = list.map((b) => read(b, set.team)), newer = (i: number) => { const r = all[i]!; return "refused" in r && r.refused === "UNSUPPORTED_VERSION"; }, ids = all.map((r) => ("ok" in r ? r.ok.id : null)), had = ids.map((id) => id !== null && set.has(id));
      if (!set.has(set.team)) { const first = all.find((r) => "ok" in r && r.ok.id === set.team); if (first && "ok" in first) await this.#save([first.ok]); }
      if (!set.has(set.team)) return ids.map((id, i) => (id === null && !newer(i) ? "refused" : "waiting")); // without the first record nothing can be judged
      const t = takeIn(set, this.me, this.#sift(all.flatMap((r) => ("ok" in r ? [r.ok.rec] : []))), this.#aside), no = new Map(t.refused.map((r) => [r.id, r.code]));
      for (const r of t.refused) this.refusals.push({ code: r.code, id: r.id });
      if (this.refusals.length > 1000) this.refusals.splice(0, this.refusals.length - 1000);
      const out = new Set<Rid>(); if (t.seen) { const kept = this.#withoutOut(t.fresh, t.seen); if (kept.length < t.fresh.length) { const has = new Set(kept); for (const h of t.fresh) if (!has.has(h)) out.add(h.id); t.fresh = kept; t.seen = null; } }
      await this.writer.cameBack(t.fresh); await this.#save(t.fresh, t.seen);
      // A line brings what was dropped once more when it is asked for; a file does not. So what another record can still make right goes on waiting there.
      return ids.map((id, i) => (id === null ? (newer(i) ? "waiting" : "refused") : had[i] ? "had" : set.has(id) ? "new" : out.has(id) ? "left" : ["NOT_FOR_YOU", "NOT_KEEPER"].includes(no.get(id) ?? "") || !no.has(id) ? "waiting" : "refused"));
    });
  }
  /**
   * Whoever is out can go on putting files into the folder, and this disk would keep what is in them. So of each computer whose person is out only a little is kept that has no
   * number and counts on no side; the rest stays in its file. If it gets a number after all, it is taken then.
   */
  #withoutOut(fresh: Held[], e: Evaluation): Held[] {
    const mine = this.#mine(), others = e.others(), kept = new Map<DeviceId, number>(), nothing = (h: Held): boolean => {
      const d = (h.rec as { device?: DeviceId }).device, p = d && e.now.deviceOwner.get(d);
      return !!d && !mine.has(d) && !e.positions.has(h.id) && e.verdicts.get(h.id)?.code === "NOT_MEMBER" && !(p && personIsHere(e, p)) && !others.some((v) => ["accepted", "now"].includes(v.verdicts.get(h.id)?.status ?? ""));
    };
    if (!fresh.some(nothing)) return fresh;
    for (const h of this.set) if (nothing(h)) { const { device } = h.rec as { device: DeviceId }; kept.set(device, (kept.get(device) ?? 0) + h.size); }
    return fresh.filter((h) => { if (!nothing(h)) return true; const { device } = h.rec as { device: DeviceId }, n = (kept.get(device) ?? 0) + h.size; if (n > OUT_MOST) return false; kept.set(device, n); return true; });
  }
  /** Records that have a number and are not on this disk. */
  get numbered(): Rid[] { return this.set.has(this.set.team) ? this.set.now.missing.map((m) => m.id) : []; }
  /**
   * What a computer of the team said in a file to have on its disk. With a line to it, the line counts. `all`: everything in the folder was opened, and it was said after
   * this disk had come back: if then nothing it has is missing here, it has given all it has, as on a line (5.4).
   */
  heardInFolder(from: DeviceId, heads: Heads, all: boolean): Promise<void> {
    return this.#run(async () => {
      if (!this.set.has(this.set.team) || from === this.me || this.peers.has(from) || !deviceIsHere(this.set.now, from)) return;
      this.reports.set(from, heads); this.writer.compare(from, heads, false, this.time(), true);
      if (all && this.writer.held) this.#said.add(from);
      if (all && this.writer.held && !wantsFrom(this.set, this.me, heads, new Set(), this.#aside)) await this.#caughtUp(from);
    });
  }
  /** Every file of this very computer in the folder was opened: what it had put there is here, so it may go on from its last numbers (5.4), also if it never meets anybody. With keys of an old disk only if nobody else is left who could know more. */
  folderRead(): Promise<void> { return this.#run(async () => { const w = this.writer; w.unread = false; if (this.set.has(this.set.team) && !w.held && (!w.putBack || w.nobodyElse())) w.nothingLater(); }); }
  /** There is no shared folder of this team, or not any more: as at a start without one. */
  withoutFolder(): Promise<void> { return this.#run(async () => { const w = this.writer; if (!w.unread) return; w.unread = false; if (this.set.has(this.set.team) && w.keys.mark && !w.held && !w.putBack && w.nobodyElse()) w.fresh = true; }); }

  // ---- letting someone in, and coming back ----
  /** The key is the owner's own, the message was made for this computer, and the computer that sent it is the one it speaks for (5.4). */
  #mayReturn(peer: DeviceId, m: Extract<Message, { t: "return" }>): boolean {
    const t = this.set.now.now;
    return m.team === this.set.team && m.to === this.me && m.recovery === t.ownerKey && m.devices[0]!.device === peer && deviceIdOf(m.devices[0]!.sign_pub) === peer
      && !t.deviceOwner.has(peer) && !t.goneDevices.has(peer) && !t.lost.has(peer) && deviceAccepts(m.devices[0]!, { team: m.team, person: "", act: "return", ref: m.to }) && returnProven(m, m.sig);
  }
  /** Writes `owner_return` once the team's records are here. `trusted`: see Author.ownerReturn. `stay`: of the computers the old one let in for others, the honest ones (`author.letIn`). */
  finishReturn(trusted?: Record<DeviceId, Rid[]>, stay: DeviceId[] = []): Promise<Held[]> {
    return this.#run(async () => {
      const rescue = this.returning;
      if (!rescue) throw new Error("no rescue key");
      this.ring.reader(rescue.sign.pub, rescue.box); this.#learn(this.set.controls);
      const h = this.author.ownerReturn(rescue, trusted, stay);
      await this.#save([h]);
      this.returning = null;
      return [h];
    });
  }
  /** Another computer of the team has said that this rescue key is not the owner's. */
  notOwner = false;
  /**
   * Whether the owner can write the return now: the key is the right one, and a computer of the team has given what it has (`waits`: not yet). `letIn`: the computers
   * the lost one let in for others; who had it may have added some, so they go with it unless the owner says that they are known (5.4). `people`: whom it let in; they stay unless
   * the owner takes them out.
   */
  comingBack(): { is: "waits" | "wrong key" | "in" } | { is: "ready"; letIn: { device: DeviceId; person: PersonId }[]; people: PersonId[] } {
    if (this.notOwner) return { is: "wrong key" }; if (!this.set.has(this.set.team)) return { is: "waits" };
    const now = this.set.now.now; if (deviceIsHere(this.set.now, this.me)) return { is: "in" }; if (this.returning && this.returning.sign.pub !== now.ownerKey) return { is: "wrong key" };
    if (![...this.peers].some(([d, p]) => deviceIsHere(this.set.now, d) && p.heads && !p.open && !p.got)) return { is: "waits" };
    const { computers, people } = this.author.letIn(now.owner); return { is: "ready", letIn: computers, people };
  }
  /** The return, and this computer as the main one, for nobody else may be it any more. Cut off in between, it goes on where it was. */
  async comeBack(rescue: Identity, stay: DeviceId[], out: PersonId[] = []): Promise<void> {
    if (!deviceIsHere(this.set.now, this.me)) { this.returning = rescue; await this.finishReturn(undefined, stay); }
    this.returning = rescue; // whoever has not got the return yet takes this computer for a stranger, so it goes on saying who it is
    if (this.set.now.terms.keeper !== this.me) await this.repair({ rescue });
    for (const p of out) if (this.set.now.now.people.has(p)) await this.act((a) => a.removeMember(p));
  }
  /**
   * Whether another computer of the team has the return. Until then the rescue key is still needed: without it nobody would listen to this computer.
   * Not by `via` alone, whose message led here, if there are others: he may be out by now, and have shown an old state of the team in which he is not.
   */
  returnHeard(via: DeviceId | null = null): boolean {
    const h = this.set.controls.find((x) => x.rec.type === "owner_return" && x.rec.new_device.device === this.me); if (!h) return false; const e = this.set.now, n = e.positions.get(h.id);
    const who = via === null ? undefined : e.now.deviceOwner.get(via), others = [...e.now.people.keys()].some((p) => p !== who && p !== e.now.owner);
    if (![...this.reports].some(([d, heads]) => d !== this.me && deviceIsHere(e, d) && !(others && e.now.deviceOwner.get(d) === who) && (heads.loose.includes(h.id) || (n !== undefined && reportedNumber(this.set, heads, n))))) return false;
    this.returning = null; return true;
  }
  /** Someone here looks at a request: returns what to send so that both screens show the numbers. */
  lookAt(peer: DeviceId): Promise<Message[]> { return this.#run(async () => this.desk.begin(peer)); }
  /** "The numbers are the same", or not. Yes writes the record that lets exactly that computer in. */
  answerJoin(peer: DeviceId, same: boolean): Promise<Held[]> {
    return this.#run(async () => {
      const a = this.desk.answer(peer, same), j = a.accept;
      if (!j) return this.#attempt(a);
      const forWhom = this.set.now.now.invites.get(j.invite_id)?.for;
      const h = forWhom === undefined ? this.author.addMember(j) : this.author.addComputer(forWhom, j.devices[0]!, { invite_id: j.invite_id, join_proof: j.join_proof });
      await this.#save([h]);
      return [h];
    });
  }
  async #attempt(a: { revoke?: string }): Promise<Held[]> {
    if (this.desk.failed.size) await this.store.writeAtomic(JOINS, canonical(Object.fromEntries(this.desk.failed)));
    if (!a.revoke || this.writer.held) return [];
    const h = this.author.make("invite_revoke", { invite_id: a.revoke });
    await this.#save([h]);
    return [h];
  }
}
