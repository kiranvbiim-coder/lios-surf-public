// One running computer of a team: its store, core's Computer, the connections, and the picture for the screens. The host owns timers and
// connections; nothing in here decides anything about records.
import type { B64, Connection, DeviceId, InviteId, LocalStore, Message, Transport } from "../contract.ts";
import { canonical, parseStrict } from "../codec.ts";
import type { Computer } from "../core/computer.ts";
import { deviceIsHere } from "../core/evaluate.ts";
import sodium from "libsodium-wrappers";
import { commitTo, numbers } from "../core/sas.ts";
import { digits } from "../../ui/digits.ts";
import { Alive } from "./alive.ts";
import { Calling, CROWDED, readAnswer } from "./answer.ts";
import { Caller, addressesOf, deviceOfAddress } from "./lines.ts";
import { Here, isHere, type HereMessage } from "./here.ts";
import { isReach, ReachBook, type Reach, type ReachMessage } from "./reach.ts";
import { Team, type Core } from "./team.ts";

export interface HostOptions { /** does this computer have a network? Only for the words on screen */ online?: () => boolean; /** where others can be reached: from the invitation. More is learned from the team (reach.ts) */ dial?: string[]; transport?: Transport; log?: (what: string) => void; /** saving failed, or something broke. A store that has failed takes nothing more: the program ends and starts again from the disk */ trouble?: (e: Error) => void; /** sees every message as it arrives, before anything else (proof only) */ heard?: (m: Message) => void; tick_ms?: number; /** where a newcomer can reach this computer, first of all in invitations */ reach?: string[] | (() => string[]); /** this computer's own addresses now, as ip:port: told to the team */ at?: () => string[]; /** the keys of the team's computers, whenever they change (the link's `trust`) */ trust?: (sign_pubs: B64[]) => void; /** this computer has new keys (an old disk was put back): whatever proves who it is has to start again */ keys?: () => Promise<void>; /** 127.0.0.1 counts as an address: tests on one machine only */ here?: boolean; /** a stranger's line without a wish to join is closed after this: two minutes */ stranger_ms?: number; /** tests: alive.ts */ silent_ms?: number; answer_ms?: number; /** takes this team's store and keys off this computer (erase.ts); `stop` ends the host */ wipe?: (stop: () => Promise<void>) => Promise<void>  }
/** For an invitation: finds out where this computer can be called from outside, so that `reach` can say it (where.ts). */
export interface HostOptions { ready?: () => Promise<void>; /** tests: how long the answer's call may fail before it is said */ failed_ms?: number }
export const STRANGERS_MAX = 20;
/** What the real link can do beyond the contract. The test link cannot. */
type Line = Connection & { seenAt?: string; abort?(reason: string): void };

export class Host {
  readonly lines = new Map<DeviceId, Connection>(); readonly #near = new Here(); readonly alive: Alive<Connection>; /** cut because nobody answered, and since when nothing was heard; until it says something again */ readonly #silent = new Map<DeviceId, string>();
  /** Newcomers whose answer was pasted here. */
  #calling: Calling | null = null; /** whose answer was pasted for which invitation, until that is over: also after the hour in which this computer calls */ #pasted = new Map<InviteId, { name: string; device: DeviceId }>(); /** let in: where they came from, until the record says that they are in */ #letIn = new Map<DeviceId, string>();
  #busy: Promise<void> | null = null; #again = false; #stopped = false; #apart = false; #timers = new Set<Timer>(); #me: DeviceId; #drawn = -1; #broken = ""; #calls: Caller; #book!: ReachBook; #trusted = ""; /** this computer dialled */ #mine = new WeakSet<Connection>(); #heard = new WeakMap<Connection, number>(); /** whose question each open ping is: core's, or ours whether anybody is there */ #pings = new WeakMap<Connection, ("core" | "host")[]>(); /** a second line, until it is clear whether the first one lives */ #second = new Map<DeviceId, Connection>(); #wrongNumbers = new Map<DeviceId, number>(); /** lines of people who were in the team when we last looked */ #inside = new WeakSet<Connection>();
  private constructor(readonly computer: Computer & Core, readonly team: Team, private options: HostOptions, private store: LocalStore) {
    this.#me = computer.me;
    this.alive = new Alive<Connection>({ ask: (c) => this.#ping(c, "host"), cut: (c, quiet) => { this.#silent.set(c.remote, new Date(Date.now() - quiet).toISOString()); this.#cut(c, "no answer"); }, later: (c) => (this.#me < c.remote ? 0 : 1500) }, undefined, options.silent_ms, options.answer_ms);
    this.#calls = new Caller({ connect: (a) => options.transport!.connect(a), attach: (c) => this.attach(c, true), has: (p) => this.lines.has(p) || this.#second.has(p), may: (p) => !this.#stopped && !this.#out && this.computer.held?.why !== "other machine" && (p === null || !this.stranger(p)), first: (p) => p !== null && this.computer.set.has(this.computer.set.team) && this.computer.set.now.terms.keeper === p });
  }
  static async start(computer: Computer & Core, store: LocalStore, options: HostOptions = {}): Promise<Host> {
    const h = new Host(computer, await Team.open(computer, store), options, store); await h.#openBook();
    if (options.online) h.team.online = options.online;
    h.team.docs.tell = (m) => h.#here(m);
    h.team.near = () => h.#near.now; h.team.mute = (d) => { const c = h.lines.get(d); return !!c && !h.alive.spoke(c); }; h.team.silentSince = (d) => h.#silent.get(d);
    if (options.wipe) h.team.wipe = () => options.wipe!(() => h.stop());
    h.team.gate = { get reach() { return h.#invite(); }, look: (p) => h.lookAt(p), answer: (p, typed) => h.answerJoin(p, typed), ...(options.ready ? { ready: options.ready } : {}), ...(options.transport ? { takeAnswer: (text) => h.takeAnswer(text), calling: () => h.#callsNow() } : {}) };
    const beat = setInterval(() => { h.alive.beat([...h.lines.values()].filter((c) => !h.stranger(c.remote))); void h.settle(); }, options.tick_ms ?? 1000); h.#timers.add(beat);
    await h.settle(); for (const address of options.dial ?? []) h.#calls.want(address, { good: true }); for (const d of h.#book.known()) h.#call(d); if (computer.set.has(computer.set.team)) await h.team.finishChats().catch((e) => h.#wrong(e)); return h;
  }

  /** This computer knows, from the record itself, that it is out. Whoever left by their own wish goes on calling until the main computer has it. */
  get #out(): boolean { const { set, me } = this.computer; return set.has(set.team) && set.now.now.deviceOwner.has(me) && !deviceIsHere(set.now, me) && this.team.silent; }
  // ---- where the others are ----
  async #openBook(): Promise<void> {
    const { computer } = this, now = () => computer.set.now, key = (d: DeviceId) => (computer.set.has(computer.set.team) && deviceIsHere(now(), d) ? now().now.people.get(now().now.deviceOwner.get(d)!)?.devices.get(d)?.sign_pub ?? null : null);
    this.#book = await new ReachBook(computer.set.team, computer.me, (d) => sodium.crypto_sign_detached(d, computer.author.me.sign.secret), { key, confirmed: (d) => now().now.acts(d) }, this.store, undefined, !!this.options.here).open();
  }
  /** For an invitation: this computer first, then up to two others that answered. */
  #invite(): string[] { const r = this.options.reach, own = typeof r === "function" ? r() : r ?? []; return [...new Set([...own, ...this.#calls.addresses])].slice(0, 3); }
  /** Calls whoever is known and not on the line, tells the link whom to trust, says where this computer is. */
  #people(): void {
    const { set } = this.computer; if (!set.has(set.team)) return;
    const keys = [...set.now.now.people.values()].flatMap((p) => [...p.devices.values()]).filter((d) => d.device !== this.#me && deviceIsHere(set.now, d.device)).map((d) => d.sign_pub).sort();
    if (this.#trusted !== keys.join()) { this.#trusted = keys.join(); this.options.trust?.(keys);
      for (const [d, at] of this.#letIn) if (!this.stranger(d)) { this.#letIn.delete(d); this.#book.cameFrom(d, at); }
      for (const [d, c] of this.lines) { const seen = (c as Line).seenAt; if (seen && !this.stranger(d)) this.#book.cameFrom(d, seen); } // a stranger when the line came up, and one of the team by now
      for (const d of this.#book.known()) this.#call(d); } // whoever is new is called back where he came from: his router lets in only whom he calls, and so does ours
    if (this.options.at) this.#book.reachedAt(this.options.at());
    this.#pass(this.#book.beat(), null);
  }
  #pass(list: Reach[], from: DeviceId | null): void {
    for (const r of list) if (r.device !== this.#me) this.#call(r.device);
    for (const [peer, c] of this.lines) { if (this.stranger(peer)) continue; const news = list.filter((r) => peer !== from && peer !== r.device); if (news.length) this.#send(c, { t: "reach", list: news }); }
  }
  /** At the addresses it says, and at those of the invitation. The key is ours, from its record, never from what was said. */
  #call(d: DeviceId): void {
    if (!this.options.transport) return; const { now } = this.computer.set.now, key = now.people.get(now.deviceOwner.get(d) ?? "")?.devices.get(d)?.sign_pub, at = this.#book.at(d), was = this.#book.was(d); if (was) at.unshift(was); if (!key || !at.length) return;
    const given = (this.options.dial ?? []).filter((a) => deviceOfAddress(a) === d).flatMap(addressesOf); this.#calls.want(`lios1.${key}@${[...new Set([...at, ...given])].slice(0, 12).join()}`, { fresh: true, good: was !== null });
  }
  /** After sleep, or when the network came back: lines that are dead are cut now instead of in 20 seconds, and everybody is called at once. */
  async wake(): Promise<void> { this.#book.again(); this.#calls.now(); await Promise.all([...this.lines.values()].map(async (c) => { if (!(await this.#answers(c, 1500))) this.#cut(c, "no answer after sleep"); })); this.#calls.now(); }
  #drop(c: Connection, why: string): void { this.lines.delete(c.remote); this.#cut(c, why); }
  #cut(c: Line, why: string): void { if (c.abort) c.abort(why); else void c.close(why); }
  /** Is anybody there? */
  async #answers(c: Connection, ms = 3000): Promise<boolean> {
    let over = false; c.onClosed(() => { over = true; }); const before = this.#heard.get(c) ?? 0, end = performance.now() + ms; this.#ping(c, "host");
    while (!over && performance.now() < end) { if ((this.#heard.get(c) ?? 0) > before) return true; await Bun.sleep(20); }
    return false;
  }
  /** For measurements: how many ms until this computer answers. */
  async asks(peer: DeviceId): Promise<number> { const c = this.lines.get(peer), t = performance.now(); return c && (await this.#answers(c, 120_000)) ? performance.now() - t : 0; }
  #ping(c: Connection, who: "core" | "host"): void { const all = this.#pings.get(c) ?? []; all.push(who); this.#pings.set(c, all); c.send(canonical({ t: "ping" })).catch(() => {}); }

  /**
   * A connection whose other end is proved by the transport. `mine`: this computer dialled. Two that dial each other get two lines: both keep the one that was
   * dialled by the smaller device id, so they never close both. If the same side dialled twice, it has lost the first one: the new one counts.
   * A newcomer has two lines as well, when his call and that of a pasted answer cross. He closes neither (start.ts), and his request goes on on the one that stays (#goesOn).
   */
  attach(c: Connection, mine = false): void {
    const first = this.lines.get(c.remote); if (this.#stopped) { void c.close("stopping"); return; }
    if (this.computer.held?.why === "other machine") { void c.close("not yet"); return; } // two with one name would push each other off the line: first its person says what this one is
    if (mine) this.#mine.add(c);
    if (first && this.#mine.has(first) !== mine && this.#mine.has(first) === this.#me < c.remote) { // the first one is the one to keep, unless the other computer has started anew and knows nothing of it
      const other = this.#second.get(c.remote); this.#second.set(c.remote, c); void other?.close("another line");
      void this.#answers(first).then((alive) => { if (this.#second.get(c.remote) !== c) return; this.#second.delete(c.remote); if (alive && this.lines.get(c.remote) === first) { void c.close("another line"); this.#calls.look(); return; } if (this.lines.get(c.remote) === first) this.#drop(first, "no answer"); this.attach(c, mine); });
      return;
    }
    if (this.stranger(c.remote) && !this.lines.has(c.remote)) {
      const strangers = [...this.lines].filter(([p]) => this.stranger(p));
      if (strangers.length >= STRANGERS_MAX && ![...this.computer.desk.expected.values()].includes(c.remote)) { // whoever has been here longest without asking for anything makes room, so twenty silent ones can't shut the door
        // Of one internet address that holds the most places first: whoever floods from one place pushes out only himself.
        const at = (l: Line) => (l.seenAt ?? "").replace(/:\d+$/, ""), many = new Map<string, number>(); for (const [, l] of strangers) many.set(at(l), (many.get(at(l)) ?? 0) + 1);
        const silent = strangers.filter(([, l]) => !this.#asking.has(l)).sort((a, b) => many.get(at(b[1]))! - many.get(at(a[1]))!)[0]; if (!silent) { void c.close("too many strangers"); return; }
        this.#cut(silent[1], CROWDED);
      }
    }
    const peer = c.remote, old = this.lines.get(peer); if (old) { this.lines.delete(peer); void old.close("another line"); }
    this.lines.set(peer, c); this.options.log?.(`connected ${peer.slice(0, 6)}`);
    c.onClosed((why) => { if (this.lines.get(peer) === c || !this.lines.has(peer)) this.#wrongNumbers.delete(peer); // the next attempt has new numbers, and a newcomer keeps his key
       if (this.lines.get(peer) !== c) return; this.lines.delete(peer); this.options.log?.(`closed ${peer.slice(0, 6)}: ${why}`); void this.computer.disconnect(peer).then(() => { this.team.seen(peer); this.team.changed(); this.#calls.look(); return this.settle(); }).catch((e) => this.#wrong(e)); });
    c.onReceive((frame) => void this.#receive(c, frame).catch((e) => this.#wrong(e)));
    const hello = this.computer.connect(peer); if (!this.stranger(peer)) { for (const m of hello) this.#send(c, m); const list = this.#book.everything(); if (list.length) this.#send(c, { t: "reach", list }); } // a stranger speaks first: a wish to join, or the owner's return
    const seen = (c as Line).seenAt; if (!this.stranger(peer) && seen) { this.#book.cameFrom(peer, seen); this.#call(peer); }
    if (this.stranger(peer)) this.#patience(c, this.options.stranger_ms ?? 120_000);
    this.team.changed(); void this.settle();
  }
  /** Closes the line of someone who is still a stranger then. */
  #patience(c: Connection, ms: number): void { const t = setTimeout(() => { this.#timers.delete(t); if (this.lines.get(c.remote) !== c || !this.stranger(c.remote)) return; if (ms < 600_000 && this.#asking.has(c)) this.#patience(c, 600_000); else void c.close("waited too long"); }, ms); this.#timers.add(t); c.onClosed(() => { clearTimeout(t); this.#timers.delete(t); }); }
  /** Strangers who asked for something: they get ten minutes (5.3). */
  #asking = new WeakSet<Connection>(); /** of them, those who asked with an invitation */ #joined = new WeakSet<Connection>(); /** of them, those whose request had begun on another line */ #moved = new WeakSet<Connection>(); /** the person here wants to see their numbers, and there are none yet */ #looked = new Set<DeviceId>(); /** the owner has just answered these */ #deciding = new Set<DeviceId>();
  /** The numbers of a new term are here and not yet all they stand for. Until they are, nobody on the line is told to go: the one who sends them may be named only further on, and with other keys than before nobody could call him again. */
  get #half(): boolean { const { set } = this.computer; return set.has(set.team) && set.now.judgedTo !== set.now.terms.head.n; }
  /** Not (or no longer) in the team: told nothing until core has let it in. */
  /** Whom the message for the owner's way back names is none while she is on it: her disk learns only bit by bit who is in the team. */
  stranger(peer: DeviceId): boolean { const { set } = this.computer; return set.has(set.team) && !deviceIsHere(set.now, peer) && !(this.computer.returning && ["waits", "wrong key"].includes(this.computer.comingBack().is) && this.options.dial?.some((a) => deviceOfAddress(a) === peer)); }
  /** The newcomer reads the numbers aloud and the inviter TYPES them: "are they the same?" gets a yes too easily. Wrong twice: not let in. */
  async lookAt(peer: DeviceId): Promise<void> { if (!this.computer.desk.requests.get(peer)?.numbers) this.#looked.add(peer); const out = await this.computer.lookAt(peer), c = this.lines.get(peer); if (c) for (const m of out) this.#send(c, m); } // the line as it is now: it may have changed over meanwhile
  /**
   * Core takes one request from a computer. When its line changed over, the same wish comes once more on the line that stays: it is the same request, with the same keys and
   * the same numbers, so nobody gets new numbers or a new try from it. Null: something else, and core's answer (close) counts.
   */
  #goesOn(c: Connection, m: Message): Message[] | null {
    const r = this.computer.desk.requests.get(c.remote); if (!r || this.lines.get(c.remote) !== c || !this.stranger(c.remote)) return null;
    if (m.t === "join" && !this.#joined.has(c) && Buffer.compare(canonical(m), canonical(r.join)) === 0) { this.#moved.add(c); return [{ t: "join_status", status: "waiting" }, ...(r.key ? [{ t: "sas", step: "commit", commit: commitTo(r.key.pub, r.join) } as const] : [])]; }
    if (m.t === "sas" && m.step === "key" && r.key && r.numbers && this.#moved.delete(c) && numbers(r.join, { device: this.#me, key: r.key.pub }, m.key, r.key.secret, m.key) === r.numbers) return [{ t: "sas", step: "key", key: r.key.pub }];
    return null;
  }
  async answerJoin(peer: DeviceId, typed: string | null): Promise<void> {
    if (typed !== null && !this.computer.desk.requests.get(peer)?.numbers) throw new Error("The connection broke before that. New numbers come on the other screen: ask for those."); // the old ones let nobody in, and are no wrong try either
    const want = this.computer.desk.requests.get(peer)?.numbers?.replace(/\D/g, ""), same = typed !== null && !!want && digits(typed) === want, times = (this.#wrongNumbers.get(peer) ?? 0) + 1;
    if (typed !== null && !same && times < 2) { this.#wrongNumbers.set(peer, times); throw new Error("These are not the numbers of this computer. Ask for them once more, by phone or face to face."); }
    this.#wrongNumbers.delete(peer); this.#looked.delete(peer); this.#deciding.add(peer); try { await this.computer.answerJoin(peer, same); } finally { this.#deciding.delete(peer); } const c = this.lines.get(peer), seen = (c as Line | undefined)?.seenAt; if (same && seen) this.#letIn.set(peer, seen); if (c) this.#joined.delete(c); if (c) this.#send(c, { t: "bye", reason: same ? "let in" : "not let in" }); await this.settle();
    if (typed !== null && !same) throw new Error("Not let in: the numbers were wrong twice. Someone else may be on the line.");
  }
  /** What the newcomer's LiOS made when nobody could reach the other: from now on this computer calls him too. It decides nothing. */
  async takeAnswer(message: string): Promise<void> {
    const { set } = this.computer, made = () => this.team.door().invited, a = readAnswer(message, set.team, (id) => (made().some((i) => i.id === id) ? set.now.now.invites.get(id)?.pub ?? null : null), (d) => set.now.now.deviceOwner.has(d));
    this.#calling ??= new Calling({ connect: (to) => this.options.transport!.connect(to), attach: (c) => this.attach(c, true), ...(this.options.failed_ms ? { failed_ms: this.options.failed_ms } : {}), still: (id) => !this.#stopped && made().some((i) => i.id === id), there: (d) => this.lines.has(d), changed: () => { this.#keepPlaces(); this.team.changed(); }, here: !!this.options.here });
    const { name } = made().find((i) => i.id === a.invite_id)!; this.#pasted.set(a.invite_id, { name, device: a.device }); this.#calling.take(a, name); this.#keepPlaces();
  }
  /** Whom this computer calls. Whoever did not come in the hour stays on the list as not reached, so that the sentence with what to do stays too. */
  #callsNow(): { name: string; failed?: true }[] {
    const c = this.#calling; if (!c) return []; const calls = new Set(c.places.map(([i]) => i)); for (const i of this.#pasted.keys()) if (this.#isOver(i)) this.#pasted.delete(i);
    return [...c.list, ...[...this.#pasted].filter(([i, p]) => !calls.has(i) && !this.lines.has(p.device)).map(([, { name }]) => ({ name, failed: true as const }))];
  }
  /** Used or cancelled. */
  #isOver(id: InviteId): boolean { const { now, early } = this.computer.set.now; return now.revoked.has(id) || early.revoked.has(id) || !!now.invites.get(id)?.used; }
  /** A computer whose answer was pasted has a place at the door, whoever else comes: one for each invitation. A place, no right: the numbers decide. Gone with the invitation, the hour, or this program. */
  #keepPlaces(): void { const { expected } = this.computer.desk; expected.clear(); for (const [i, d] of this.#calling?.places ?? []) expected.set(i, d); }
  /** Whoever no longer has a place at the door hears it, and his LiOS asks again by itself: his place was taken, or the invitation was cancelled. */
  #clearDoor(): void {
    const { desk } = this.computer;
    for (const [p, r] of desk.requests) if (this.#isOver(r.join.invite_id) && !this.#deciding.has(p)) { desk.requests.delete(p); const c = this.lines.get(p); if (c) { this.#joined.delete(c); this.#send(c, { t: "join_status", status: "refused" }); void c.close("refused"); } }
    for (const [p, c] of this.lines) if (this.#joined.has(c) && !desk.requests.has(p) && !this.#deciding.has(p) && this.stranger(p)) { this.#joined.delete(c); this.#send(c, { t: "bye", reason: CROWDED }); }
  }
  /** Nothing that goes wrong here may end the process or pass unseen. */
  #wrong(e: unknown): void {
    const err = e instanceof Error ? e : new Error(String(e)); if (this.#stopped) return;
    if (this.#broken !== err.message) { this.#broken = err.message; this.options.trouble?.(err); }
    this.team.setTrouble((err as { diskFull?: boolean }).diskFull || /disk full/i.test(err.message) ? "This computer's disk is full. Nothing new can be saved until there is space." : err.name === "StoreFailedError" ? "LiOS can't save on this computer right now." : "LiOS could not finish something and tries again. Your work so far is saved. If this stays for some minutes, close LiOS and open it again.");
  }
  /** Tells the team mates on a line whom else this computer has one to, and takes in what they said. */
  #whoIsHere(): void {
    const { set, me } = this.computer; if (!set.has(set.team)) return; const mates = [...this.lines].filter(([p, c]) => !this.stranger(p) && this.alive.spoke(c)), mine = mates.map(([p]) => p);
    if (deviceIsHere(set.now, me)) for (const [, c] of mates) { const m = this.#near.tell(c, mine); if (m) this.#send(c, m); }
    const gone = this.#near.look(mates.map(([, c]) => c), (d) => d !== me && deviceIsHere(set.now, d)); if (!gone) return;
    for (const d of gone) if (!this.lines.has(d)) this.team.seen(d); this.team.changed();
  }
  #send(c: Connection, m: Message | ReachMessage | HereMessage): void { if (m.t === "ping") { this.#ping(c, "core"); return; } c.send(canonical(m)).catch(() => {}); if (m.t === "bye") void c.close(m.reason); }
  /** Who has a document open, on to everybody who may read it. */
  #here(m: Extract<Message, { t: "presence" }>, from?: DeviceId): void { if (this.computer.held) return; /* an old disk: it does not know yet who was taken off */ for (const l of this.lines.values()) if (l.remote !== from && l.remote !== m.device && !this.stranger(l.remote) && this.team.docs.mayHave(m, l.remote)) this.#send(l, m); }
  /** On the way back: where others are, as told before the history was here. */
  readonly #shown = new Map<DeviceId, unknown[]>();
  async #receive(c: Connection, frame: Uint8Array): Promise<void> {
    this.#heard.set(c, (this.#heard.get(c) ?? 0) + 1); if (this.lines.get(c.remote) !== c) return; if (this.alive.heard(c)) { this.#silent.delete(c.remote); this.team.changed(); }
    let m: Message; try { m = parseStrict(frame) as Message; } catch { void c.close("not understood"); return; }
    this.options.heard?.(m); if (m?.t === "pong") { this.alive.heard(c, true); if (this.#pings.get(c)?.shift() === "host") return; } // our own question
    const said: unknown = m; if (isReach(said)) { if (this.computer.returning && this.computer.comingBack().is !== "in") { this.#shown.set(c.remote, said.list); void this.settle(); return; } if (!this.stranger(c.remote)) this.#pass(this.#book.take(c.remote, said.list), c.remote); return; }
    if (isHere(said)) { if (!this.stranger(c.remote) && this.#near.take(c, said)) this.#whoIsHere(); return; }
    let answers = await this.computer.receive(c.remote, m); if ((m.t === "join" || m.t === "sas") && answers.some((a) => a.t === "bye")) answers = this.#goesOn(c, m) ?? answers; const was = (s: string) => answers.some((a) => a.t === "join_status" && a.status === s);
    if (was("waiting") || (m.t === "return" && !answers.some((a) => a.t === "bye"))) { this.#asking.add(c); if (m.t === "join") { this.#joined.add(c); this.#clearDoor(); } } // only whoever really holds an invitation, or is the owner, may stay longer
    if (this.computer.desk.requests.get(c.remote)?.numbers) this.#looked.delete(c.remote); else if (m.t === "join" && was("waiting") && this.#looked.has(c.remote)) answers = [...answers, ...(await this.computer.lookAt(c.remote))]; // the line broke before the numbers were there: nobody has to press again
    for (const a of answers) this.#send(c, a);
    if (m.t === "return" && !answers.some((a) => a.t === "bye")) { const list = this.#book.everything(); if (list.length) this.#send(c, { t: "reach", list }); } // the owner, proved: with the history goes where the others can be reached, for this computer may be the one that is out by now
    if (m.t === "presence") { if (!answers.some((a) => a.t === "bye") && !this.stranger(c.remote) && this.team.docs.heard(m)) this.#here(m, c.remote); return; }
    if (m.t === "bye" && m.reason === "removed") this.team.toldOut(c.remote);
    if (was("refused")) void c.close("refused"); else if (m.t === "bye") void c.close("goodbye"); // nothing more is heard on it, so it may not stand here as if it were a line
    if (m.t === "hello" || m.t === "have" || m.t === "bye" || m.t === "join" || m.t === "sas") this.team.changed(); // what others report to have
    await this.settle();
  }

  /** Does everything that is due and tells the others what is new. Calls that come while it works are done together afterwards. */
  settle(): Promise<void> {
    if (this.#busy) { this.#again = true; return this.#busy; }
    return (this.#busy = this.#work().then(() => { if (this.#broken) { this.#broken = ""; this.team.setTrouble(""); } }, (e) => this.#wrong(e)).finally(() => { this.#busy = null; if (this.#again && !this.#stopped) { this.#again = false; void this.settle(); } }));
  }
  async #work(): Promise<void> {
    if (this.#stopped) return;
    for (let i = 0; i < 20 && (await this.computer.tick()); i++);
    if (this.#apart && this.computer.held?.why !== "other machine") void this.wake(); this.#apart = this.computer.held?.why === "other machine"; // now it may call
    if (this.computer.me !== this.#me) { // an old disk was put back: it is a new computer now
      this.#me = this.computer.me; await this.#openBook(); this.#trusted = ""; if (this.options.at) this.#book.reachedAt(this.options.at());
      // Said while the old lines still stand: afterwards nobody knows where to call the new one, and it may be the only one that can be called.
      const here = this.#book.beat().filter((r) => r.device === this.#me); if (here.length) for (const [p, c] of this.lines) if (!this.stranger(p)) this.#send(c, { t: "reach", list: here });
      for (const c of [...this.lines.values()]) void c.close("new keys"); await this.options.keys?.();
    }
    if (this.#shown.size && ["ready", "in"].includes(this.computer.comingBack().is)) for (const [d, list] of [...this.#shown]) { this.#shown.delete(d); this.#pass(this.#book.take(d, list), d); } // it could not be checked before the history was here
    if (this.computer.set.has(this.computer.set.team)) this.#clearDoor(); // just let in: nothing of the team is here yet, and nobody stands at this door
    for (const [peer, c] of [...this.lines]) {
      if (this.stranger(peer)) { if (this.#inside.has(c) && !this.#half) { for (const m of this.computer.goodbye(peer)) this.#send(c, m); void c.close("ask again"); } continue; } // just removed: told by the record itself, now, since this computer may have other keys when it calls again
      this.#inside.add(c); const m = this.computer.news(peer); if (m) this.#send(c, m);
    }
    this.#whoIsHere(); this.#people(); await this.#book.save(); if (this.computer.set.has(this.computer.set.team)) { await this.team.daily(); if (await this.team.leaveIfReached()) this.#again = true; } // just let in: nothing of the team is here yet
    if (this.computer.set.size !== this.#drawn) { this.#drawn = this.computer.set.size; this.team.changed(); } // an idle second draws nothing
  }
  async stop(): Promise<void> {
    this.#stopped = true; this.#calls.stop(); this.#calling?.stop(); for (const c of this.#second.values()) void c.close("stopping"); for (const t of this.#timers) clearTimeout(t); await this.#busy; for (const c of [...this.lines.values()]) await c.close("stopping"); await this.team.saveNotes(); if (this.computer.set.has(this.computer.set.team)) await this.computer.markChecked(); // nothing of the team is here yet: nothing was checked
  }
}
