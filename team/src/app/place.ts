// One team on this computer: its folder, its keys, its connection. LiOS-Surf's helper (pipe.ts) holds one for each team of the person.
// `slot` is the name of the folder and what LiOS-Surf calls the team: it exists before the team does (while asking to be let in).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import type { DeviceId, PersonId, TeamId, Transport } from "../contract.ts";
import { b64d, b64e } from "../codec.ts";
import { Computer } from "../core/computer.ts";
import { encode, newIdentity, read, type Held, type Identity } from "../core/records.ts";
import type { Keys, Vault } from "../core/writer.ts";
import { irohLink, samePorts, type Link, type LinkOptions } from "../link/index.ts";
import { openStore, readDamagedFile, readDamagedStore, setAsideDamagedStore, StoreDamagedError, StoreFailedError, StoreInUseError, StoreNewerError, type SqliteStore } from "../store/index.ts";
import type { StartView } from "../../ui/source.ts";
import { erase } from "./erase.ts";
import { SharedFolder, type SharedOptions } from "./folder.ts";
import { nextMessage, readNext } from "./heir.ts";
import { Host } from "./host.ts";
import { deviceOfAddress } from "./lines.ts";
import { NEWER, readRescue, rescueText, type KeptKeys } from "./keys.ts";
import type { TeamPlace } from "../core/join.ts";
import { Start } from "./start.ts";
import type { Team } from "./team.ts";
import type { Proven } from "../link/proven.ts";
import { ADDRESS_SERVER, Kept, outside } from "./where.ts";

export interface PlaceOptions {
  folder: string; slot: string; /** lios-link */ program: string | Proven; /** the store's worker, if packed */ worker?: string;
  /** resolves when the keys lie in the Keychain */ save(keys: KeptKeys): Promise<void>;
  /** something that belongs to this machine alone, such as its hardware number; never sent (core/mark.ts) */ machine?: string;
  /** the keys are gone from the Keychain; asked twice, it is no error */ forget(): Promise<void>; /** the team was deleted here */ gone(): void;
  /** may the LiOS address server be asked where this computer comes from? (where.ts) */ find_address(): boolean; /** tests: another server; the link in simulated routers */ server?: string; link?: (o: LinkOptions) => Link; outside?: (l: Link) => Promise<string[]>;
  /** tests: how soon an answer without effect is said to both */ no_way_ms?: number; /** tests: how often the shared folder is looked at, and another storage */ shared?: Pick<SharedOptions, "every_ms" | "quiet_ms" | "beat_ms" | "storage" | "clock">;
  changed(): void; trouble(text: string, final: boolean): void;
  /** tests only: where to listen, and that 127.0.0.1 counts */ bind?: string[]; here?: boolean; log?: (line: string) => void;
}
const FULL = "This computer's disk is full. LiOS needs room to repair your team's data. Nothing is lost: it goes on when there is room.";
/** team.json. `form`: as for the keys (keys.ts). */
const FORM = 1;
interface Known { form?: number; team: TeamId; reach: string[]; company: string; /** let in, but the program ended before the team's database was made */ fresh?: boolean; /** the owner is on the way back with the rescue key, which waits in the Keychain until it is done; `stay`: the computers of others the owner knows; `out`: the people the owner does not know; `done`: back, but nobody else is known to have heard it, so the key is still needed */ back?: { stay?: DeviceId[]; out?: PersonId[]; done?: true }; /** its person said yes to a repair that has not ended: the damaged database goes, or is, in store/damaged under this number */ repair?: number }
/**
 * Every record about people, computers, rights and keys once more, a line each, outside the database. Lost words are lost words; a lost one of these would let somebody
 * in again who was taken out, or shut somebody out for good. Written after the database has it, read only by a repair, each line for itself.
 */
const PEOPLE = "people.log", isPeople = (h: Held) => h.rec.type !== "change" && h.rec.type !== "order";
/** A part of this team's data on this disk can't be read any more. Nothing was changed; `Place.repair` is the way on. */
export class PlaceDamaged extends Error { override name = "PlaceDamaged"; constructor() { super("A part of your team's data on this computer can't be read any more. LiOS has left it as it is."); } }
/** What a repair takes along beside the records, if it can still be read: words that were not sent yet, drafts, counted tries of invitations, addresses. Not the place where this computer stood (`pin`): it may lie in a hole, and what it signed itself says it too. */
const TAKEN_ALONG = ["words", "notes", "joins", "reach", "doc-drafts", "doc-own", "doc-kept"];
export class Place {
  #keys: Keys | null = null; #store: SqliteStore | null = null; #host: Host | null = null; #shared: SharedFolder | null = null; #line: Link | null = null; #known: Known | null = null; #begin: Start | null = null; #asleep = false; #here: boolean | null = null; #rescue = ""; #stopped = false; #erasing = false; /** where this computer comes from, asked when the last invitation was made */ #seen: string[] = []; #asking: Link | null = null;
  readonly dir: string;
  private constructor(readonly o: PlaceOptions) { this.dir = `${o.folder}/team/${o.slot}`; }
  get slot(): string { return this.o.slot; }
  /** The team's screens; null until its first records are here. */
  get team(): Team | null { const h = this.#host; return h && !this.#onWay && h.computer.set.has(h.computer.set.team) ? h.team : null; }
  /** The folder that carries the team's records beside the direct lines (folder.ts). There as soon as this computer was let in, before it has anything of the team. */
  get folder(): SharedFolder | null { return this.#shared; }
  get start(): Start | null { return this.#host && !this.#onWay ? null : this.#begin; }
  get view(): StartView { if (this.#onWay) return this.#backView(); return this.#host || !this.#begin ? { step: "entering", company: this.#known?.company ?? "" } : this.#begin.view; }

  /** A team that is on this computer already. Keys null: LiOS-Surf has none for it. */
  static async open(o: PlaceOptions, keys: KeptKeys | null): Promise<Place> {
    const p = new Place(o); p.#known = JSON.parse(readFileSync(`${p.dir}/team.json`, "utf8")) as Known; if (!(p.#known.form! <= FORM)) throw new Error(NEWER); if (keys) { const { rescue = "", ...own } = keys; p.#keys = own; p.#rescue = rescue; }
    if (!keys) throw new Error(`The keys of this computer for "${p.#known.company}" are missing. It can only come back in as a new computer.`);
    p.#store = await (p.#known.repair === undefined ? p.#openStore() : p.#rebuilt(p.#known.repair)); try { await p.#run(await (p.#known.fresh || p.#known.back ? p.#enter(keys.now) : Computer.open(p.#store, p.#vault, p.#known.team))); } catch (e) { await p.#store.close(); throw e; }
    if (p.#rescue && !p.#known.back && p.team?.waiting()?.kind === "removed") void p.#inTurn(async () => { p.#rescue = ""; await p.#keep(p.#keys!); }).catch(() => {}); // it waited for a handover that never came, and its person is out
    if (p.#known.back?.done) p.#untilHeard(); else if (p.#known.back) { p.#beginning(); const at = p.#host!.computer.comingBack().is; if (at === "in" || p.#known.back.stay) void p.#finishBack().catch((e: Error) => o.trouble(e.message, false)); }
    return p;
  }
  /**
   * After PlaceDamaged and its person's yes. The damaged files are moved aside and kept; what is still right of them begins a new database, and this
   * computer signs nothing until its team has given back the rest (core: held, damaged). Asked for again, or begun and cut off, it goes on where it was.
   */
  static async repair(o: PlaceOptions, keys: KeptKeys | null): Promise<Place> {
    const p = new Place(o); p.#known = JSON.parse(readFileSync(`${p.dir}/team.json`, "utf8")) as Known; if (!(p.#known.form! <= FORM)) throw new Error(NEWER);
    if (keys && p.#known.repair === undefined) try { await (await p.#openStore()).close(); } catch (e) { if (!(e instanceof PlaceDamaged)) throw e; let k = 1; while (existsSync(`${p.dir}/store/damaged/${k}`)) k++; p.#know({ ...p.#known, repair: k }); }
    return Place.open(o, keys);
  }
  async #rebuilt(k: number): Promise<SqliteStore> {
    const dir = `${this.dir}/store`, from = `${dir}/damaged/${k}`, { worker } = this.o, done = () => { const { repair: _, ...known } = this.#known!; this.#know(known); };
    if (!existsSync(from)) {
      let at: string; try { at = await setAsideDamagedStore(dir, worker); } catch (e) {
        // Whole again: a bad moment of the drive. Never taken for that: the empty one that another press on the same button has just begun.
        if (!(e as Error).message.includes("not damaged") || existsSync(from)) throw e; const s = await this.#openStore();
        try { let any = false; for await (const _ of s.readRecords()) { any = true; break; } if (!any) throw e; done(); return s; } catch (x) { await s.close(); throw x; }
      }
      const n = Number(basename(at)); if (n !== k) { this.#know({ ...this.#known!, repair: n }); return this.#rebuilt(n); }
    }
    const s = await this.#openStore().catch(async (e) => { if (!(e instanceof PlaceDamaged)) throw e; await setAsideDamagedStore(dir, worker); return this.#openStore(); }); // the half-made one was hurt too: once more from the first
    try {
      const there = new Set<number | bigint>(); for await (const r of s.readRecords()) there.add(Bun.hash(r.bytes)); // cut off last time: what is there already
      const take = async (b: Uint8Array) => { const id = Bun.hash(b); if (there.has(id)) return; there.add(id); s.append(b); if (there.size % 1000 === 0) await s.commit(); };
      // Both hold them in the order they came. What only the second copy has goes to its place, before the next one that both have: some judgements ask what was here first.
      const second: { b: Uint8Array; id: number | bigint }[] = []; for (const line of this.#people()) { try { const b = b64d(line); if ("ok" in read(b, this.#known!.team)) second.push({ b, id: Bun.hash(b) }); } catch { /* this line is damaged too */ } }
      const whole = new Set<number | bigint>(); for await (const r of readDamagedStore(from, undefined, worker)) whole.add(Bun.hash(r.bytes));
      const at = new Map(second.map((x, i) => [x.id, i])); let next = 0; const upTo = async (n: number) => { for (; next < n; next++) if (!whole.has(second[next]!.id)) await take(second[next]!.b); };
      for await (const r of readDamagedStore(from, undefined, worker)) { const i = at.get(Bun.hash(r.bytes)); if (i !== undefined) await upTo(i); await take(r.bytes); }
      await upTo(second.length);
      for (const name of TAKEN_ALONG) { const b = await readDamagedFile(from, name, worker); if (b) await s.writeAtomic(name, b); }
      await Computer.damaged(s); done();
    } catch (e) { await s.close().catch(() => {}); throw e instanceof StoreFailedError ? new Error(FULL) : e; }
    return s;
  }
  #people(): string[] { try { return readFileSync(`${this.dir}/${PEOPLE}`, "utf8").split("\n").filter(Boolean); } catch { return []; } }
  /** Each line begins with a line break: one that was cut off by a power cut spoils no other. */
  #keepPeople(c: Computer): void {
    const f = `${this.dir}/${PEOPLE}`, note = (list: Held[], flush = false) => { if (list.length && !this.#erasing) try { appendFileSync(f, list.map((h) => `\n${b64e(encode(h.rec))}`).join(""), { mode: 0o600, flush }); } catch (e) { this.o.log?.(`trouble: ${PEOPLE}: ${(e as Error).message}`); } }; // a full disk is said by the database
    const there = new Set(this.#people()); note(c.set.controls.filter((h) => !there.has(b64e(encode(h.rec)))), true); c.onSaved = (list) => note(list.filter(isPeople));
  }
  static has(folder: string, slot: string): boolean { return existsSync(`${folder}/team/${slot}/team.json`); }
  /** In no team yet. Nothing is written before a team is made or this computer was let in. */
  static begin(o: PlaceOptions): Place { const p = new Place(o); p.#beginning(); return p; }
  #beginning(): void {
    const p = this, { o } = p;
    p.#begin = new Start({ back: (at, rescue) => p.#comeBack(at, rescue), known: (people) => p.#backIn(people), stopBack: () => p.#stopBack(), link: (me) => (p.#asking = p.#irohs(me, o.bind)), outside: (l) => p.#outside(l as Link), near: (l) => (l as Link).addresses(), here: !!o.here, ...(o.no_way_ms ? { no_way_ms: o.no_way_ms } : {}),
      async create(company, name) { const rescue = newIdentity(); p.#rescue = rescueText(rescue); p.#store = await p.#openStore();
        const c = await Computer.create(p.#store, p.#vault, company, name, rescue).catch(async (e) => { await p.#store!.close(); p.#store = null; p.#rescue = ""; rmSync(p.dir, { recursive: true, force: true }); throw e; }); // there is no team: next time from the start
        p.#know({ team: c.set.team, reach: [], company }); await p.#run(c); await p.#host!.team.createRoom({ kind: "channel", name: "General", people: [] }); /* a new company starts with a place to write */ },
      async enter(team, me, reach) { const v = p.#begin!.view, company = "company" in v ? v.company : ""; // The others have let these very keys in, so they must not be lost: a locked Keychain is waited for.
        mkdirSync(p.dir, { recursive: true, mode: 0o700 }); if (p.#asking) p.#put("port.json", { at: samePorts(p.#asking.addresses()) }); // the inviter calls this very port
        p.#know({ team, reach, company, fresh: true }); // before the keys: keys in the Keychain must always have a team on the disk to belong to
        for (;;) try { await p.#vault.save({ now: me, old: [] }); break; } catch (e) { if (p.#stopped) return; o.trouble((e as Error).message, false); await Bun.sleep(3000); }
        p.#store = await p.#openStore(); await p.#run(await p.#enter(me)); } });
    p.#begin.subscribe(o.changed);
  }

  // ---- the owner's way back, on a new computer (CONTRACT 5.4) ----
  get #onWay(): boolean { return !!this.#known?.back && !this.#known.back.done; }
  /** Nothing of the team is on this computer yet. The key waits in the Keychain until the return is written: a crash in between must not ask for the paper again. */
  async #comeBack(at: TeamPlace, rescue: string): Promise<void> {
    const me = newIdentity(); mkdirSync(this.dir, { recursive: true, mode: 0o700 }); this.#rescue = rescue;
    try { this.#know({ team: at.team, reach: at.reach, company: at.team_name, back: {} }); await this.#vault.save({ now: me, old: [] }); this.#store = await this.#openStore(); await this.#run(await this.#enter(me)); }
    catch (e) { await this.#undone(); throw e; }
  }
  #backView(): StartView {
    const { company, back } = this.#known!, c = this.#host?.computer; if (!c) return { step: "back", company, state: "asking" };
    const at = c.comingBack(); if (at.is === "wrong key") return { step: "back", company, state: "wrong key" }; if (at.is === "in" || back!.stay) return { step: "back", company, state: "finishing" }; if (at.is !== "ready") return { step: "back", company, state: "asking" };
    // Everybody, not only whom the lost computer let in: this is the team as one computer knows it, and whoever was taken out since still stands in it, perhaps the very one who gave the message.
    this.#asked = at; const { people, owner, deviceOwner } = c.set.now.now, ask = this.#askedAbout = [...people.keys()].filter((p) => p !== owner), via = this.#via(), through = via && people.get(deviceOwner.get(via) ?? "")?.name;
    return { step: "back", company, state: "who", ...(through ? { through } : {}), people: ask.map((id) => { const computers = at.people.includes(id) ? 0 : at.letIn.filter((l) => l.person === id).length; return { id, name: people.get(id)?.name ?? "", ...(at.people.includes(id) ? { lately: true as const } : {}), ...(computers ? { computers } : {}) }; }) };
  }
  /** The computer that the message named. */
  #via(): DeviceId | null { return deviceOfAddress(this.#known?.reach[0] ?? ""); }
  /** `people`: those the owner says are in her team. Everybody else is out. */
  async #backIn(people: string[]): Promise<void> {
    const c = this.#host?.computer, now = c?.comingBack(), at = now?.is === "waits" ? this.#asked ?? now : now; if (!c || /* the answer counts too when the line has gone since the question */ !this.#onWay || (at?.is !== "ready" && !this.#known!.back!.stay)) throw new Error("Not yet: nobody of your team is on.");
    if (at?.is === "ready" && [...c.set.now.now.people.keys()].some((p) => p !== c.set.now.now.owner && !this.#askedAbout.includes(p))) { this.o.changed(); throw new Error("More of your team has come in. Look at the list again."); } // nobody is taken out unseen
    if (at?.is === "ready") this.#know({ ...this.#known!, back: { stay: at.letIn.filter((l) => people.includes(l.person)).map((l) => l.device), out: [...c.set.now.now.people.keys()].filter((p) => p !== c.set.now.now.owner && !people.includes(p)) } }); await this.#finishBack();
  }
  /** Whom the last list on the screen named. */
  #askedAbout: PersonId[] = [];
  #asked: Extract<ReturnType<Computer["comingBack"]>, { is: "ready" }> | null = null; #finishing: Promise<void> | null = null;
  #finishBack(): Promise<void> {
    return (this.#finishing ??= (async () => {
      const c = this.#host!.computer, key = readRescue(this.#rescue)!.key; this.o.changed(); await c.comeBack(key, this.#known!.back!.stay ?? [], this.#known!.back!.out ?? []); await this.#host!.settle();
      this.#know({ ...this.#known!, back: { done: true } }); this.#begin = null; this.o.changed(); this.#untilHeard();
    })().finally(() => { this.#finishing = null; }));
  }
  /** Once another computer has the return, the key goes: it is on paper. */
  #untilHeard(): void {
    const c = this.#host!.computer, t = setInterval(() => { if (this.#stopped || this.#erasing) { clearInterval(t); return; } if (!c.returnHeard(this.#via())) return; clearInterval(t); const { back: _, ...known } = this.#known!; this.#know(known); this.#rescue = ""; void this.#keep(this.#keys!).catch(() => {}); }, 250); // if the Keychain says no, it lets go of it with its next save
  }
  /** Changed one's mind, or the wrong key: nothing of it stays here. */
  async #stopBack(): Promise<void> { if (!this.#onWay || this.#finishing || this.#stopped) return; if (this.#host?.computer.comingBack().is === "in") return; await this.#undone(); this.o.changed(); }
  async #undone(): Promise<void> {
    const h = this.#host; this.#host = null; await this.#shared?.stop(); this.#shared = null; await h?.stop(); await this.#line?.stop(); this.#line = null; await this.#store?.close(); this.#store = null; this.#rescue = ""; this.#keys = null; this.#known = null;
    await this.o.forget().catch(() => {}); rmSync(this.dir, { recursive: true, force: true });
  }
  /** The owner's rescue key while it still waits in the Keychain beside the other keys. It came there with the very first save, before there was a team. */
  get rescue(): string | null { return (!this.#known?.back && this.#mineNow() && this.#rescue) || (this.#swap && rescueText(this.#swap.next)) || null; }
  /** A key that waits for the day its person is the owner is not shown before. */
  #mineNow(): boolean { const c = this.#host?.computer; if (!c || !this.#rescue || !c.set.has(c.set.team)) return true; const t = c.set.now.now; return t.isOwners(c.me) && readRescue(this.#rescue)?.key.sign.pub === t.ownerKey; }
  #inTeam(): Computer { const c = this.#host?.computer; if (!c || !this.team || this.#known?.back || this.team.waiting()?.kind === "removed") throw new Error("Not now: this computer is not in the team."); return c; }
  /** I am to become the owner: my rescue key is made here and waits in the Keychain; what the present owner needs of it goes out as a text. */
  nextOwner(): Promise<string> { return this.#inTurn(async () => {
    const c = this.#inTeam(), was = this.#rescue; if (c.set.now.now.isOwners(c.me)) throw new Error("You are the owner already."); if (c.set.now.now.unconfirmed.has(c.me)) throw new Error("This computer has to be confirmed first.");
    const key = was ? readRescue(was)!.key : newIdentity(); // asked again: the same one, since the first text may be on its way
    const used = c.set.now.now.ownKeys.has(key.sign.pub), next = used ? newIdentity() : key; if (!was || used) { this.#rescue = rescueText(next); try { await this.#keep(this.#keys!); } catch (e) { this.#rescue = was; throw e; } }
    return nextMessage(c, next);
  }); }
  /** I hand the team over: with this computer and my rescue key (CONTRACT 5.5, 8.). Done when the main computer has written it. */
  async handOver(person: PersonId, text: string, rescue: string): Promise<void> {
    const c = this.#inTeam(), t = c.set.now.now, key = readRescue(rescue)?.key; if (!t.isOwners(c.me)) throw new Error("Only the owner can hand the team over.");
    if (!t.people.has(person) || person === t.owner) throw new Error("This person is not in the team."); if (this.team!.claims().length) throw new Error("The team is being handed over already. Stop that first.");
    const next = readNext(c, person, text); if (!key) throw new Error("This is not a whole rescue key."); if (key.sign.pub !== t.ownerKey) throw new Error("This is not the rescue key of this team, or it was replaced already.");
    await c.act((a) => a.handOver(person, next, key)); this.team!.changed(); await this.#host!.settle();
  }
  /** The owner makes a new rescue key with the old one (CONTRACT 5.4: this computer alone may not, or a thief's hands on it could). Both are only in memory, and nothing has
   *  changed, until `rescueDone` says that the new one is kept elsewhere: then the old one is dead. Closed before that: the old one goes on. */
  #swap: { old: Identity; next: Identity } | null = null;
  get swapping(): boolean { return !this.#rescue && !!this.#swap; }
  newRescue(old: string): void {
    if (!old.trim()) { this.#swap = null; return; }
    const c = this.#host?.computer, key = readRescue(old)?.key; if (!c || !this.team || this.#known?.back) throw new Error("Not now: this computer is not in the team yet.");
    if (!c.set.now.now.isOwners(c.me)) throw new Error("Only the owner has a rescue key."); if (this.#rescue) throw new Error("Your first rescue key still waits here. Keep that one safe first.");
    if (!key) throw new Error("This is not a whole rescue key."); if (key.sign.pub !== c.set.now.now.ownerKey) throw new Error("This is not the rescue key of this team, or it was replaced already.");
    this.#swap = { old: key, next: newIdentity() };
  }
  /** Its person has kept it elsewhere: gone from this computer once this returns. If the Keychain refuses, it still waits. */
  rescueDone(): Promise<void> { return this.#inTurn(async () => {
    const swap = !this.#rescue && this.#swap; if (swap) { await this.#host!.computer.act((a) => a.replaceRescue(swap.old, swap.next)); this.#swap = null; this.team?.changed(); return; }
    const was = this.#rescue; if (!was || !this.#keys) return; this.#rescue = ""; try { await this.#keep(this.#keys); } catch (e) { this.#rescue = was; throw e; } }); }
  /** One save after the other, or an older set of keys could be the last one written. */
  #saving: Promise<unknown> = Promise.resolve();
  #inTurn<T>(f: () => Promise<T>): Promise<T> { const r = this.#saving.then(f); this.#saving = r.catch(() => {}); return r; }
  async #keep(k: Keys): Promise<void> { if (this.#erasing) throw new Error("This team is being deleted here."); const { rescue: _, ...own } = k as KeptKeys; await this.o.save(this.#rescue ? { ...own, rescue: this.#rescue } : own); this.#keys = own; }

  async #enter(me: Identity): Promise<Computer> { const c = await Computer.enter(this.#store!, this.#vault, this.#known!.team, me, this.#known!.back ? readRescue(this.#rescue)?.key ?? null : null); const { fresh: _, ...known } = this.#known!; this.#know(known); return c; }
  /** While an invitation is open its port is kept, and if the network gave this computer another one, its text is made anew. */
  readonly #kept = new Kept({ look: () => this.#outside(this.#line!), wanted: () => !this.#stopped && !this.#asleep && !!this.team?.door().invited.length, changed: (at) => { this.#seen = at; this.team?.moved(); } });
  readonly #vault: Vault = { load: async () => this.#keys, save: (k) => this.#inTurn(() => this.#keep(k)), machine: () => this.o.machine };
  #outside(l: Link): Promise<string[]> { return this.o.outside ? this.o.outside(l) : outside(l, this.o.find_address() ? this.o.server ?? ADDRESS_SERVER : "", !!this.o.here); }
  async #openStore(): Promise<SqliteStore> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try { return await openStore(`${this.dir}/store`, this.o.worker ? { worker: this.o.worker } : {}); } catch (e) {
      if (e instanceof StoreInUseError) throw new Error("Another LiOS on this computer has this team open.");
      if (e instanceof StoreNewerError) throw new Error(NEWER);
      if (e instanceof StoreFailedError) throw new Error("This computer's disk is full. LiOS needs room to bring your team's data up to date. Nothing was changed.");
      if (e instanceof StoreDamagedError) throw new PlaceDamaged();
      throw e;
    }
  }
  #put(name: string, v: unknown): void { const f = `${this.dir}/${name}`; rmSync(`${f}.new`, { force: true }); writeFileSync(`${f}.new`, JSON.stringify(v), { flush: true, mode: 0o600, flag: "wx" }); renameSync(`${f}.new`, f); }
  #know(k: Known): void { this.#known = { ...k, form: FORM }; this.#put("team.json", this.#known); }
  /** The same port as last time: the others and open invitations know it. */
  #irohs(me: Identity, bind?: string[]): Link { return (this.o.link ?? irohLink)({ secret: me.sign.secret, program: this.o.program, refused: (why) => this.o.trouble(why, false), ...(bind ? { bind } : {}), ...(this.o.log ? { log: this.o.log } : {}) }); }
  #bind(): string[] | undefined {
    let at: string[] = []; try { at = (JSON.parse(readFileSync(`${this.dir}/port.json`, "utf8")) as { at: string[] }).at; } catch { /* the first time any free one */ }
    if (this.o.bind) return this.o.bind.map((b) => (b.endsWith(":0") ? b.slice(0, -1) + (at.find((x) => x.startsWith("[") === b.startsWith("["))?.split(":").at(-1) ?? 0) : b)); return at.length ? at : undefined;
  }
  async #run(c: Computer): Promise<void> {
    this.#line = this.#irohs(c.author.me, this.#bind()); const its = () => this.#line!;
    const transport: Transport = { listen: (f) => its().listen(f), connect: (a) => (this.#asleep ? Promise.reject(new Error("asleep")) : its().connect(a)) };
    this.#host = await Host.start(c, this.#store!, { dial: this.#known!.reach, ...(this.o.no_way_ms ? { failed_ms: this.o.no_way_ms } : {}), transport, reach: () => [its().address([...new Set([...this.#seen, ...its().addresses()])])], ready: async () => { this.#seen = await this.#outside(its()); this.#kept.named(this.#seen); }, wipe: (stop) => this.#wipe(stop), at: () => its().addresses(), trust: (k) => its().trust(k), ...(this.o.here ? { here: true } : {}),
      keys: async () => { await its().stop(); this.#line = this.#irohs(c.author.me, this.#bind()); await this.#listen(); },
      trouble: (e) => (this.o.log?.(`trouble: ${e.stack ?? e.message}`), this.o.trouble(e.name === "StoreFailedError" ? "LiOS can't save on this computer right now." : "LiOS could not finish something and tries again.", e.name === "StoreFailedError")) });
    this.#keepPeople(c);
    if (this.#here !== null) this.online(this.#here);
    const h = this.#host; this.#shared = await SharedFolder.open({ dir: this.dir, own: this.o.folder, computer: c, store: this.#store!, settle: () => h.settle(), lines: () => h.lines.keys(), changed: () => { h.team.changed(); this.o.changed(); }, ...(this.o.log ? { log: this.o.log } : {}), ...this.o.shared });
    await this.#listen(); this.#host.team.subscribe(this.o.changed); this.o.changed();
  }
  async #listen(): Promise<void> { await this.#line!.listen((c) => (this.#asleep ? void c.close("asleep") : this.#host!.attach(c))); this.#put("port.json", { at: samePorts(this.#line!.addresses()) }); }
  async #wipe(stop: () => Promise<void>): Promise<void> {
    this.#erasing = true; try { await erase(this.dir, () => this.o.forget(), async () => { this.#stopped = true; await this.#shared?.stop(); await stop(); await this.#line!.stop(); await this.#store!.close(); }); } catch (e) { if (!this.#stopped) this.#erasing = false; throw e; } this.o.gone();
  }

  /** Everything is on the disk and the others know that this computer is away, instead of waiting 20 seconds for it. */
  async sleep(): Promise<void> { this.#asleep = true; const h = this.#host; if (!h) return; for (const c of [...h.lines.values()]) await c.close("asleep"); await h.settle(); await h.team.saveNotes(); await this.#store!.commit(); await this.#shared?.sleep(); }
  async wake(): Promise<void> { this.#asleep = false; if (this.#seen.length) this.#kept.named(this.#seen); this.#shared?.wake(); await this.#host?.wake(); }
  online(yes: boolean): void { this.#here = yes; const h = this.#host; if (!h) return; h.team.online = () => yes; h.team.changed(); if (yes && !this.#asleep) void h.wake(); }
  async stop(): Promise<void> { this.#stopped = true; this.#kept.stop(); await this.#begin?.stopJoin(); await this.#shared?.stop(); await this.#host?.stop(); await this.#line?.stop(); await this.#store?.close(); }
}
