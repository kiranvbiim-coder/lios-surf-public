// The shared folder of one computer: what is new there goes to core, what is missing there is written. One `visit` does both.
// Longer than 80 lines because every step has to be safe to stop at any point; the order of the steps is what makes it so (docs/shared-folder.md).
//
// What always holds: a record on this disk is still to be written (`pending`), or in a file of ours on its way (`outbox`), or in a file that was opened here.
import type { DeviceId, SharedEntry, SharedStorage, TeamId } from "../contract.ts";
import { b64e, canonical } from "../codec.ts";
import { lockUnder, MOST, openFile, openPart, ridOf, sealFile, sha, unpack, whose, type Head, type Lock, type Part } from "./format.ts";
import { Damage, type Damaged } from "./damage.ts";
import { FolderRing } from "./ring.ts";
import { fileName, packName, parseName, type Name } from "./names.ts";
import { newsOf, type News } from "./news.ts";
import { NotNow, Patience } from "./patience.ts";
import { name32, raw, type FolderState, type Odd, type Row, type Sent } from "./state.ts";
import { NameTaken, systemClock, type Between, type Clock, type FolderKeys, type FolderRecords, type Key, type ReadsStart, type Saved } from "./types.ts";

const HOUR = 3_600_000, LEAST_LEAP = 2 ** 20, LEAP = 2 ** 30, /** Numbers of ours lie far below this; what is above was planted. */ TOP = 5e14;
export const LIMITS = {
  /** Bytes of records in one file, bytes of files in one pack, and of files opened at once. */
  batch: 4 << 20, pack: 24 << 20, group: 16 << 20, /** Longer files are not read at all. */ file: 64 << 20, /** What waits for something else is kept in memory up to here. */ pool: 64 << 20,
  /** So many files of ours make a pack; so many unread files make a pack worth reading. */ small: 128, worth: 8,
  /** Another computer's record is written by this one if it was not in the folder for so long. Sync programs can be hours late. */ grace: 12 * HOUR,
  /** A file counts as lost after so many lists without it, over at least so long. */ miss: 3, missFor: HOUR,
  parallel: 4, /** Files read per visit from computers that are out, from names nobody knows, and of a present computer beyond the numbers one expects. */ was: 256, unknown: 16, unexpected: 256, /** Files read again because something in them had to wait. */ again: 16,
  /** A file that does not open is reported after so long; one that is only spoken of after `grace`. For each who reports, so many files a day are written again. */ badAfter: 3 * HOUR, asksPerDay: 32,
  mostWait: 120_000, listEvery: HOUR,
};
export interface Options { team: TeamId; storage: SharedStorage & ReadsStart; records: FolderRecords; keys: FolderKeys; state: FolderState; clock?: Clock; random?: () => number; limits?: Partial<typeof LIMITS>;
  /** This computer starts from the folder alone: it writes nothing before `yes` (CONTRACT 5.4). */ fromFolder?: boolean }
/** `named`: a file of a computer that is in speaks of this one, so it is real. `tries`: how often it was tried. */
export interface Problem { found: string; device: DeviceId; why: Odd["why"] | "waits"; named: boolean; tries: number }
export interface Visit {
  /** The whole list was read and nothing in it is unread. */ complete: boolean;
  read: number; wrote: number; /** records new on this disk */ fresh: number; /** records not in the folder yet */ pending: number; /** of these, held back while it is open who owns the team */ held: number;
  /** Come back after this pause: the folder is away or its storage is busy. */ waitMs: number; why?: string; /** `saving`: the folder can be read but takes nothing. `code`: the system's word for it; AWAY: the folder is not there. */ failed?: { saving: boolean; code: string };
  /** Files of computers that are in, not read yet: there are too many for one visit. */ left: number;
  /** The whole list was read, and of the files of this very computer in it every one was opened here, or is known to be lost. */ own: boolean;
  /** `emptied`: most files are gone at once. Someone has to say whether to write them again (`writeAgain`) or put them back. */
  blocked?: "no team key" | "waits for a yes" | "read only" | "emptied";
  problems: Problem[];
}
interface Want { name: Name; found: string; version: string; size: number; tries: number; /** how often this very one did not open */ bad: number; again?: boolean }
interface Got { name: Name; ids: Uint8Array[]; holds: number[] }

export class Folder {
  readonly #s: FolderState; readonly #clock: Clock; readonly #random: () => number; readonly #ask: Patience; readonly #ring: FolderRing; readonly #damage: Damage; readonly limits: typeof LIMITS;
  readonly #hinted = new Map<string, SharedEntry>(); #stop: () => void;
  #queue: Promise<unknown> = Promise.resolve();
  #k = 0; #mine = new Set<string>(); #lastList = -Infinity; #v = 0; #emptied = false; #fresh = false;
  constructor(readonly o: Options) {
    const s = (this.#s = o.state); this.#clock = o.clock ?? systemClock; this.#random = o.random ?? Math.random; this.limits = { ...LIMITS, ...o.limits };
    this.#ask = new Patience(this.#clock, this.#random, this.limits.mostWait); this.#ring = new FolderRing(o.team, o.keys, s); this.#damage = new Damage(s, o.keys, this.limits);
    if (s.get("store") !== o.records.store) s.tx(() => { s.forget(); s.set("store", o.records.store); s.set("moved", this.#clock.now()); if (o.fromFolder && s.get("asks") === null) s.set("asks", "yes"); });
    this.#stop = o.storage.notice("", (e) => this.#hinted.set(e.path, e));
  }
  close(): void { this.#stop(); }
  /** The storage has told of something new since the last look. */
  get told(): boolean { return this.#hinted.size > 0; }

  // ---- for the person ----
  /** How old is what the folder gives? Per computer, by its own clock. */
  news(): News { return newsOf(this.#s, this.#clock.now()); }
  /** The person has seen exactly this news and wants to go on. */
  yes(seen: News): void { if (this.news().token !== seen.token) throw new Error("the news has changed since it was shown"); this.#s.tx(() => this.#s.set("asks", "no")); }
  /** When something of another computer last appeared here, and how many of our files nobody has said they read. Nothing can tell whether the sync program runs. */
  moving(): { last: number; unread: number } { const s = this.#s, read = s.number("read by"), me = this.o.keys.device(); return { last: s.number("moved"), unread: s.after(me, read) }; }
  /** Files that stay damaged or missing: whose computer is asked to write them again, or that nobody has them any more. */
  damaged(): Damaged[] { return this.#damage.list(); }
  /** The person has read that this one is lost; it is not waited for any longer. */
  noted(path: string): void { this.#damage.noted(path); }
  /** After `emptied`: everything that was in the lost files is written again from here. */
  writeAgain(): void { this.#s.tx(() => this.#s.set("again", "yes")); }

  /** `full`: read the whole list; otherwise only what `notice` told. By default the list is read at the start and once an hour. */
  visit(o: { full?: boolean; write?: boolean } = {}): Promise<Visit> { const p = this.#queue.then(() => this.#visit(o)); this.#queue = p.catch(() => {}); return p; }
  async #visit({ full = this.#clock.now() - this.#lastList >= this.limits.listEvery, write = true }: { full?: boolean; write?: boolean }): Promise<Visit> {
    const s = this.#s, now: Visit = { complete: false, read: 0, wrote: 0, fresh: 0, pending: 0, held: 0, waitMs: 0, left: 0, own: false, problems: [] };
    s.tx(() => { this.#v = s.number("visit") + 1; s.set("visit", this.#v); }); this.#self();
    try {
      await this.#collect();
      if (write && !full && (s.waiting || s.get("tell") !== null || s.outbox().length)) full = true; // first what is there: it may say with which key, and for whom, one writes now
      const here = await this.#look(full);
      if (full) await this.#missing(here);
      const late = await this.#settle(here, write && s.get("asks") !== "yes");
      const left = await this.#read(here, now, full);
      await this.#collect();
      now.complete = full && !left && !now.problems.length && !s.named().length; now.own = full && this.#ownRead();
      if (!write && now.fresh && this.o.records.note?.("team")) s.tx(() => s.set("tell", "yes")); // said with the next file
      if (late) throw late; // it takes nothing more; what is new in it was read all the same
      if (!write) now.blocked = "read only";
      else if (s.get("asks") === "yes") now.blocked = "waits for a yes";
      else if (this.#emptied) now.blocked = "emptied";
      else await this.#write(now);
    } catch (e) { if (!(e instanceof NotNow)) throw e; now.waitMs = Math.max(1, e.waitMs); now.why = e.why; now.failed = { saving: e.saving, code: e.code }; now.complete = false; }
    now.pending = s.waiting;
    return now;
  }

  /** Nothing of the team is here yet, so nobody can be known: a computer that starts from the folder alone. */
  get #nobody(): boolean { return !this.o.keys.teamKeys().length; }
  /**
   * How far is this computer believed? Whoever is in: what the heads of its files say. One who is out, or whom nobody knows, can still make files that open, for the door needs
   * only public keys: then nothing in the head counts, and each record stands for itself in core.
   */
  #by(d: DeviceId): "here" | "was" | "unknown" { return this.#nobody || d === this.o.keys.device() ? "here" : this.o.keys.known(d); }
  /** This computer has other keys than last time (CONTRACT 5.4), so in the folder it is another writer: with a row of files of its own, and nothing before the first. */
  #self(): void {
    const s = this.#s, me = this.o.keys.device(), was = s.get("me"); if (was === me) return;
    s.tx(() => { s.set("me", me); if (was !== null) for (const k of ["last", "read by"]) s.unset(k); });
    if (was !== null) { this.#k = 0; this.#mine = new Set(); }
  }
  #ownRead(): boolean { const s = this.#s, me = this.o.keys.device(); return ![...this.#mine].some((p) => p.startsWith("o") && !s.has(p)) && !s.named().some((n) => n.device === me) && !s.waits().some((r) => r.device === me); }

  // ---- what this computer has ----
  /** Looks at every record saved here since the last time. What did not come out of the folder has to go into it. */
  async #collect(): Promise<void> {
    const s = this.#s;
    for (;;) {
      const list = await this.o.records.after(s.number("cursor"), 1000);
      if (!list.length) return;
      s.tx(() => { const now = this.#clock.now(); for (const r of list) { const id = raw(r.id); if (!s.tookFromFolder(id)) s.want(id, r.mine ? 0 : now + this.limits.grace); } s.set("cursor", list.at(-1)!.n); });
    }
  }

  // ---- what is there ----
  /** The files that are there, under the names they were written with. One can be there more than once, as a copy. */
  async #look(full: boolean): Promise<Here> {
    const s = this.#s, here: Here = new Map(), told = [...this.#hinted];
    let list = told.map(([, e]) => e);
    if (full) {
      try { list = await this.#ask.ask(() => this.o.storage.list(""), 120_000); } catch (e) { throw e instanceof NotNow ? e : new NotNow(60_000, (e as Error).message, false, codeOf(e)); }
      this.#lastList = this.#clock.now(); this.#mine = new Set();
    }
    const me = this.o.keys.device(), known = s.brief(), odd = new Set(s.odds().map((x) => `${x.found} ${x.version}`));
    let moved = false;
    for (const e of list) {
      const n = parseName(e.path);
      if (!n) continue;
      if (n.device === me) this.#mine.add(n.path); else if (!moved && this.#by(n.device) === "here" && !odd.has(`${e.path} ${e.version}`) && !known.has(n.path)) moved = true;
      const all = here.get(n.path);
      if (!all) here.set(n.path, [e]); else if (!all.some((x) => x.path === e.path && x.version === e.version)) all.push(e);
    }
    for (const all of here.values()) all.sort((a, b) => a.path.length - b.path.length); // the name without an addition first
    if (moved) s.tx(() => s.set("moved", this.#clock.now()));
    for (const [p, e] of told) if (this.#hinted.get(p) === e) this.#hinted.delete(p);
    return here;
  }
  /** Files read before that are not in the list now. A list can be old and a file can be renamed, so it is looked for before it counts as lost. */
  async #missing(here: Here): Promise<void> {
    const s = this.#s, L = this.limits, now = this.#clock.now(), all = s.get("again") === "yes", absent: string[] = [], back: string[] = [], check: Row[] = [];
    let known = 0;
    for (const [path, r] of s.brief()) if (r.at_path && r.state !== "gone") { known++; if (!here.get(path)?.some((e) => e.path === r.at_path && e.version === r.version)) absent.push(path); else if (r.miss) back.push(path); }
    const away = absent.filter((path) => !here.has(path)).length;
    // Most of it gone at once: thrown away by mistake, or not the folder it was. As long as nobody else goes on in it, a person decides.
    this.#emptied = !all && away >= L.worth && away > known / 2 && !(s.get("emptied") !== null && s.number("moved") > s.number("emptied"));
    s.tx(() => {
      if (this.#emptied) { if (s.get("emptied") === null) s.set("emptied", now); return; }
      if (away <= known / 2) s.unset("emptied");
      // A file of ours that is nowhere, and that we only know by name: nobody has to wait for it. If it still turns up, it is read.
      for (const n of s.named()) if (n.device === this.o.keys.device() && now - n.since >= L.grace) { const path = fileName(n.device, n.k); if (!here.has(path)) { s.put({ path, device: n.device, from: n.k, to: n.k, pack: false }, true, "gone"); s.set("tell", "yes"); } }
      // Somebody spoke of a file by a computer that nobody has heard of since: there is none.
      if (!this.#nobody) for (const n of s.named()) if (now - n.since >= L.grace && this.#by(n.device) === "unknown" && !here.has(fileName(n.device, n.k))) s.unname(n.device, n.k);
      for (const path of back) s.missed(path, 0, 0);
      for (const path of absent) { const r = s.file(path)!; if (all || (r.miss + 1 >= L.miss && now - (r.since || now) >= L.missFor)) check.push(r); else s.missed(path, r.miss + 1, r.since || now); }
    });
    for (const r of check) {
      let at: { path: string; version: string } | null = null, sure = true;
      const there = here.get(r.path) ?? [], same = there.filter((e) => e.size === r.size).map((e) => e.path); // one of another length is another one, and is not even read
      for (const path of there.some((e) => e.path === r.at_path) ? same : [r.at_path, ...same]) {
        const got = await this.#get(path, r.size);
        if (got === "failed") sure = false; else if (got && b64e(sha(got.bytes)) === r.hash) { at = { path, version: got.version }; break; }
      }
      if (!at && !sure) continue;
      s.tx(() => {
        if (at) return s.found(r.path, at.path, at.version);
        // Lost or changed. What was in it is written again: by its writer at once, by the others if nobody has done it after a while.
        for (const id of s.ids(r.path)) s.want(id, all || (r.own && !r.pack) ? 0 : now + L.grace);
        if (r.pack) s.uncover(r); // what is still there by itself takes these off the list again
        // Another's file that still had something for us (a record that waited, a part we could not open yet) is unread again: it is waited for, and asked for if it stays away.
        if (!r.own && (r.state === "waits" || s.isShut(r.path))) { s.unread(r.path); if (!r.pack && this.#by(r.device) !== "was") s.name(r.device, r.from, now); } else s.lost(r);
      });
    }
    if (all) s.tx(() => { s.unset("again"); s.unset("emptied"); });
  }
  /** `most`: a longer one is not the one that is meant, and is never held in memory. */
  async #get(path: string, size: number, most = size): Promise<{ bytes: Uint8Array; version: string } | null | "failed"> {
    try { const got = await this.#ask.ask(() => this.o.storage.read(path, most), 60_000 + size / 50); return got && got.bytes.length <= most ? got : null; } catch (e) { if (e instanceof NotNow) throw e; return "failed"; }
  }

  // ---- files of ours on their way ----
  /** The bytes stay here until the folder shows them. Whatever was reported about a save, only that counts. `write` off: nothing is put in again. Returns why the folder takes nothing, if so. */
  async #settle(here: Here, write: boolean): Promise<NotNow | null> {
    const s = this.#s; let late: NotNow | null = null;
    if (this.#emptied) return null;
    const between = this.o.records.between?.() ?? null;
    for (const f of s.outbox()) {
      if (between && f.version === null && !(s.ids(f.path).length && s.ids(f.path).every((id) => between.before(name32(id))))) { s.tx(() => this.#withdraw(f.path)); continue; }
      const listed = here.get(f.path), hash = s.file(f.path)!.hash, arrived = (path: string, version: string) => s.tx(() => { s.settled(f.path); s.found(f.path, path, version); });
      if (f.version !== null && listed?.some((e) => e.path === f.path && e.version === f.version)) { arrived(f.path, f.version); continue; }
      if (!listed && f.version !== null && this.#v - f.since < this.limits.miss) continue; // the list is late
      const got = listed?.every((e) => e.path !== f.path || e.size > f.bytes.length) ? null : await this.#get(f.path, f.bytes.length);
      if (got === "failed") continue;
      if (got && b64e(sha(got.bytes)) === hash) arrived(f.path, got.version);
      else if (write && !late) {
        const sent = await this.#send(f).catch((e) => { if (!(e instanceof NotNow) || !e.saving) throw e; late = e; return true; });
        if (!sent) s.tx(() => {
          // Something else is under this name and stays there. After some time the records take another number.
          if (f.odd < this.limits.miss) return s.taken(f.path, f.odd + 1);
          this.#withdraw(f.path); this.#k = 0; // the next number is one that nobody can guess
        });
      }
    }
    return late;
  }
  /** That file does not go out. What is in it gets another one. */
  #withdraw(path: string): void { const s = this.#s; for (const id of s.ids(path)) s.want(id, 0); s.settled(path); s.lost(s.file(path)!); }
  /** false: the name is taken by something else. */
  async #send(f: Pick<Sent, "path" | "bytes">): Promise<boolean> {
    try { const { version } = await this.#ask.ask(() => this.o.storage.save(f.path, f.bytes), 60_000 + f.bytes.length / 50); this.#s.tx(() => this.#s.sentAs(f.path, version, this.#v)); return true; }
    catch (e) { if (e instanceof NameTaken) return false; throw e instanceof NotNow ? e : new NotNow(30_000, (e as Error).message, true, codeOf(e)); }
  }

  // ---- reading ----
  /** Returns how many files are left for the next visit. */
  async #read(here: Here, now: Visit, full: boolean): Promise<number> {
    const s = this.#s, L = this.limits, pool = new Map<string, Uint8Array>(), waiting: Got[] = [], tried = new Set<string>(), boxes = b64e(sha(canonical(this.o.keys.boxes().map((b) => b.pub))));
    if (s.get("boxes") !== boxes) s.tx(() => { s.tryClosedAgain(); s.set("boxes", boxes); }); // other keys of this computer may open what was closed
    this.#ring.learn();
    const moved = s.get("cursor") !== s.get("read at"), budget: Budget = { was: L.was, unknown: L.unknown, unexpected: L.unexpected };
    const known = s.brief(), rest = new Map([...here].filter(([path]) => known.get(path)?.state !== "done")); // the rest is read and known; there can be very many
    let again = L.again, left = 0;
    const rank = { here: 0, unknown: 1, was: 2 }, counts = new Set<string>(), first = (w: Want) => (counts.has(w.name.path) ? 0 : rank[this.#by(w.name.device)]);
    /** What is worth reading now. Asked again after each round, since each one can bring keys, people and packs. */
    const wants = (): Want[] => {
      const odd = new Map(s.odds().map((x) => [`${x.found} ${x.version}`, x])), reopen = new Set([...s.shuts().filter((x) => this.#ring.lock(x.lock)), ...s.strangers().filter((x) => this.#by(x.device) !== "unknown")].map((x) => x.path)); // a key has come for a part of it; or its computer is known by now, so its head counts
      for (const id of this.o.records.numbered?.() ?? []) for (const path of s.parkedWith(raw(id))) { reopen.add(path); counts.add(path); } // what was left in it has a number after all
      const packs: Want[] = [], loose: Want[] = [], more: Want[] = [], undone = new Map<DeviceId, number[]>(), named = new Map<DeviceId, number[]>();
      const add = (m: Map<DeviceId, number[]>, d: DeviceId, k: number) => { const a = m.get(d); if (a) a.push(k); else m.set(d, [k]); };
      for (const n of s.named()) add(named, n.device, n.k);
      const held = new Set(waiting.flatMap((g) => g.holds.map((k) => fileName(g.name.device, k)))); // came with a pack that still waits for somebody else's file
      for (const path of reopen) { const all = here.get(path); if (all) rest.set(path, all); }
      for (const [path, all] of rest) {
        if (held.has(path)) continue;
        const name = parseName(path)!, row = s.file(path);
        if (row?.state === "done" && !reopen.has(path)) { rest.delete(path); continue; }
        // One that counts as lost is still read if it is there after all; nobody waits for it.
        const said = row?.state === "gone";
        if (row && !said && !(row.state === "waits" ? row.next <= this.#v || (moved && this.#by(name.device) !== "was") : row.state === "done")) continue;
        if (!row && !name.pack) add(undone, name.device, name.from);
        for (const e of all) {
          const key = `${e.path} ${e.version}`, x = odd.get(key);
          if (tried.has(key) || (x && (x.why === "closed" ? !this.#ring.fits(path, x.hint) : x.next > this.#v))) continue;
          if (e.size > L.file) { if (!x) s.tx(() => s.odd(e.path, e.version, name, "too large", "", 1, 2 ** 50)); continue; }
          (row ? more : name.pack ? packs : loose).push({ name, found: e.path, version: e.version, size: e.size, tries: x?.tries ?? row?.tries ?? 0, bad: x?.tries ?? 0, ...(row && !said ? { again: true } : {}) });
          break; // a copy is only tried when this one is no good
        }
      }
      const within = (n: Name, ks: number[] = []) => ks.filter((k) => k >= n.from && k <= n.to);
      // A pack is worth it for many unread files, for one that is not there or does not open, and to the main computer for private parts it could not open.
      const hard = new Map<DeviceId, number[]>(), carries = this.o.keys.carriers().some((c) => c.device === this.o.keys.device());
      for (const [d, ks] of named) for (const k of ks) if (!here.has(fileName(d, k))) add(hard, d, k);
      for (const x of odd.values()) if ((x.why === "closed" || x.tries > 1) && !s.has(x.path) && x.path.startsWith("o")) add(hard, x.device, parseName(x.path)!.from);
      if (carries) for (const x of s.shuts()) if (x.path.startsWith("o")) { const n = parseName(x.path)!; add(hard, n.device, n.from); }
      const worth = this.#allow(packs.filter((p) => within(p.name, undone.get(p.name.device)).length >= L.worth || within(p.name, hard.get(p.name.device)).length), budget, () => true);
      if (worth.length) return worth;
      const named_ = new Set([...named].flatMap(([d, ks]) => ks.map((k) => fileName(d, k)))), expected = (w: Want) => named_.has(w.name.path) || s.has(fileName(w.name.device, w.name.from - 1));
      // Behind the numbers one expects come those within one leap (see #leap): a real file is there, junk can be anywhere.
      const top = s.farthest(""), near = (w: Want) => { const by = w.name.from - (top[w.name.device] ?? 0); return by > 0 && by <= LEAP + LEAST_LEAP ? 0 : 1; };
      const good = this.#allow(loose.sort((a, b) => near(a) - near(b) || a.name.from - b.name.from), budget, expected), re = more.sort((a, b) => first(a) - first(b) || a.tries - b.tries).slice(0, Math.max(0, again));
      again -= re.length; left = loose.length - good.length; const mine = (l: Want[]) => l.reduce((n, w) => n + Number(this.#by(w.name.device) === "here"), 0); now.left = mine(loose) - mine(good);
      return [...good, ...re];
    };
    for (let list = wants(); list.length; list = wants()) {
      for (let i = 0; i < list.length; ) {
        const got: (Got & { records: Uint8Array[]; notes: Uint8Array[] })[] = [];
        for (let bytes = 0; i < list.length && bytes < L.group; ) {
          const some = list.slice(i, (i += L.parallel));
          for (const w of some) { tried.add(`${w.found} ${w.version}`); bytes += w.size; }
          now.read += some.length;
          for (const g of await Promise.all(some.map((w) => this.#fetch(w)))) if (g) got.push(g);
        }
        await this.#take(got, waiting, pool, now);
      }
      this.#ring.learn();
      for (const x of s.odds()) if (x.why === "closed" && this.#ring.fits(x.path, x.hint)) tried.delete(`${x.found} ${x.version}`);
    }
    s.tx(() => {
      s.set("read at", s.get("cursor") ?? "0");
      for (const g of waiting) { const tries = (s.file(g.name.path)?.tries ?? 0) + 1; s.later(g.name.path, tries, this.#v + Math.min(2 ** tries, 32)); }
    });
    const unread = [...s.named(), ...[...here.keys()].filter((p) => !s.file(p)).map((p) => parseName(p)!).filter((n) => !n.pack).map((n) => ({ device: n.device, k: n.from }))];
    const needless = (x: Odd) => { const n = parseName(x.path)!; return n.pack && !unread.some((u) => u.device === n.device && u.k >= n.from && u.k <= n.to); };
    const named = new Set(s.named().map((n) => fileName(n.device, n.k)));
    for (const x of s.odds()) if (needless(x) || s.file(x.path)) { if (full && !here.get(x.path)?.some((e) => e.path === x.found && e.version === x.version)) s.tx(() => s.notOdd(x.found, x.version)); }
    else if (x.device === this.o.keys.device() && (x.why === "closed" || x.why === "too large" || (x.why === "damaged" && x.tries >= L.miss))) {
      if (this.o.records.putBack?.()) { this.#damage.unknown(x.path); continue; }
      // A file of ours that this computer does not remember and nobody can open. Whatever was in it is here, and not in the folder as far as we know: so it is written again.
      const n = parseName(x.path)!; s.tx(() => { s.put(n, true, "gone"); s.set("tell", "yes"); });
    } else if (here.get(x.path)?.some((e) => e.path === x.found && e.version === x.version)) now.problems.push({ found: x.found, device: x.device, why: x.why, named: named.has(x.path), tries: x.tries }); else if (full) s.tx(() => s.notOdd(x.found, x.version));
    for (const r of s.waits()) now.problems.push({ found: r.at_path, device: r.device, why: "waits", named: false, tries: r.tries });
    if (full) {
      const real = (d: DeviceId) => this.o.keys.known(d) !== "unknown"; // nobody needs a file under a name that is nobody's
      this.#damage.waitsFor(now.problems.filter((p) => p.why !== "waits" && real(p.device)).map((p) => parseName(p.found)!.path), s.named().filter((n) => real(n.device)).map((n) => fileName(n.device, n.k)).filter((p) => !here.has(p)), this.#clock.now());
    }
    this.#fresh = now.fresh > 0;
    return left;
  }
  /** Those that may be read in this visit. A flood of files by someone who is out, or under a name that is not theirs, only gets so much of the time, and comes last. */
  #allow(list: Want[], budget: Budget, expected: (w: Want) => boolean): Want[] {
    const kind = (w: Want): "here" | keyof Budget => { const k = this.#by(w.name.device); return k === "here" ? (expected(w) ? "here" : "unexpected") : k; }, rank = { here: 0, unexpected: 1, was: 2, unknown: 3 };
    return list.map((w) => ({ w, k: kind(w) })).sort((a, b) => rank[a.k] - rank[b.k]).filter(({ k }) => k === "here" || budget[k]-- > 0).map(({ w }) => w);
  }

  /** Whatever a file does to the one who reads it, it is that file that is damaged, and the look goes on with the next. */
  async #fetch(w: Want): Promise<(Got & { records: Uint8Array[]; notes: Uint8Array[] }) | null> {
    try { return await this.#open(w); } catch (e) {
      if (e instanceof NotNow) throw e; const s = this.#s; s.tx(() => { s.odd(w.found, w.version, w.name, "damaged", "", w.bad + 1, this.#v + Math.min(2 ** w.bad, 64)); if (w.again) s.later(w.name.path, w.tries + 1, this.#v + 1); }); return null;
    }
  }
  /** Reads and opens one file and keeps what it says about keys. null: nothing for core. */
  async #open(w: Want): Promise<(Got & { records: Uint8Array[]; notes: Uint8Array[] }) | null> {
    const s = this.#s, { name } = w, me = this.o.keys.device(), at = { team: this.o.team, name: name.path, device: name.device }, keys = this.#ring.team(), mine = this.o.keys.boxes();
    // One that was read before and still has to wait keeps its row; what came now was another file of that name, or half of it. The next look tries the next copy.
    const no = (why: Odd["why"], hint = "", version = w.version) => { s.tx(() => { if (!w.again || why !== "not read") s.odd(w.found, version, name, why, hint, w.bad + 1, this.#v + Math.min(2 ** w.bad, 64)); if (w.again) s.later(name.path, w.tries + 1, this.#v + 1); }); return null; };
    if (w.size > 1 << 16 && this.o.storage.start) { // junk is refused by its first bytes
      const front = await this.#ask.ask(() => this.o.storage.start!(w.found, 8192), 60_000).catch((e) => { if (e instanceof NotNow) throw e; return null; }), k = front && whose(front, name.path, keys, mine);
      if (k === "damaged") return no("damaged");
      if (k && typeof k === "object" && "hint" in k) return no("closed", k.hint);
    }
    const got = await this.#get(w.found, w.size, this.limits.file);
    if (got === "failed") return no("not read");
    if (!got) return null;
    const f = openFile(got.bytes, at, keys, mine);
    if (f.state !== "open") return no(f.state, f.state === "closed" ? f.hint : "", got.version); // of two files with one name either can come: only the one that came is judged
    const { head } = f, records: Uint8Array[] = [], notes: Uint8Array[] = [], shut: string[] = [];
    s.tx(() => {
      const by = this.#by(name.device), seenAt = this.#clock.now(); this.#ring.keep(name.path, f.key, f.door, head, by);
      if (by === "unknown") s.strange(name.path, name.device); else s.notStrange(name.path);
      if (by === "here") {
        s.name(name.device, head.prev, seenAt);
        for (const [d, k] of Object.entries(head.seen)) { s.name(d, k, seenAt); if (d === me && name.device !== me && k > s.number("read by")) s.set("read by", k); }
        this.#damage.hear(name.device, head, seenAt);
      }
      for (const k of head.gone) { const path = fileName(name.device, k); if (!s.file(path) && (by === "here" || s.isNamed(name.device, k))) s.put({ path, device: name.device, from: k, to: k, pack: false }, name.device === me, "gone"); }
    });
    for (const p of f.parts) {
      const lock = p.lock === undefined ? undefined : this.#ring.lock(p.lock);
      if (lock === null) { shut.push(p.lock!); continue; }
      const c = lock ? openPart(this.o.team, name.path, lock, p.bytes) : unpack(p.bytes);
      if (c) { for (const r of c.records) records.push(r); if (c.note.length) notes.push(c.note); } // otherwise signed by its computer and still not a part: nothing in it can be used
    }
    const ids = records.map(ridOf), was = w.again ? s.ids(name.path) : [];
    s.tx(() => {
      const row = s.file(name.path);
      s.put(name, name.device === me, "waits", { at_path: w.found, version: got.version, hash: b64e(sha(got.bytes)), size: got.bytes.length, at: head.at }, [...new Map([...was, ...ids].map((x) => [name32(x), x])).values()]);
      if (row) s.later(name.path, row.tries, row.next);
      s.unpark(name.path); s.opened(name.path); for (const l of shut) s.shut(l, name.path);
    });
    return { name, ids, holds: head.holds ?? [], records, notes };
  }
  /** Hands records to core. A file is done only when each of its records is on this disk, or never will be. */
  async #take(got: (Got & { records: Uint8Array[]; notes: Uint8Array[] })[], waiting: Got[], pool: Map<string, Uint8Array>, now: Visit): Promise<void> {
    const s = this.#s, me = this.o.keys.device();
    let list = new Map(pool);
    for (const g of got) g.ids.forEach((id, i) => list.set(name32(id), g.records[i]!));
    const unknown = new Set<string>(), parked = new Set<string>();
    while (list.size) {
      const ids = [...list.keys()], fates = await this.o.records.take([...list.values()]);
      let any = false;
      s.tx(() => ids.forEach((id, i) => {
        if (fates[i] === "waiting") { pool.set(id, list.get(id)!); return; }
        pool.delete(id);
        if (fates[i] === "left") parked.add(id);
        if (fates[i] === "new") { any = true; now.fresh++; s.arrived(raw(id)); }
      }));
      if (!any || !pool.size) break;
      list = new Map(pool); // something new may be what the others waited for
    }
    let bytes = 0;
    for (const [id, b] of pool) if ((bytes += b.length) > this.limits.pool) { pool.delete(id); unknown.add(id); }
    s.tx(() => {
      for (const g of [...waiting.splice(0), ...got]) {
        const open = (id: Uint8Array) => pool.has(name32(id)) || unknown.has(name32(id)), waits = g.ids.some(open), row = s.file(g.name.path)!;
        for (const id of g.ids) if (!open(id)) s.inFolder(id);
        if (waits) { waiting.push({ name: g.name, ids: g.ids, holds: g.holds }); continue; }
        s.put(g.name, row.own, "done", row); for (const id of g.ids) if (parked.has(name32(id))) s.park(id, g.name.path);
        for (const k of g.holds) s.cover(g.name.device, k, g.name.device === me);
      }
    });
    for (const g of got) if (!g.name.pack && g.name.device !== me && this.#by(g.name.device) === "here" && g.name.from > s.number(`heard ${g.name.device}`)) { const { at } = s.file(g.name.path)!; for (const n of g.notes) this.o.records.heard?.(g.name.device, n, at); s.tx(() => s.set(`heard ${g.name.device}`, g.name.from)); }
  }

  // ---- writing ----
  async #write(now: Visit): Promise<void> {
    const s = this.#s, key = this.o.keys.team();
    if (!key) { if (s.waiting) now.blocked = "no team key"; return; }
    const between = this.o.records.between?.() ?? null, { records } = this.o, now_ = this.#clock.now(), due = (ok: (id: string) => boolean) => s.due(now_, -1).filter((id) => ok(name32(id))).slice(0, 5000);
    if (between) { // no report, no answer, no pack, no key handed over: each would be a new file that tells when this computer heard what
      now.held = s.due(now_, -1).filter((id) => !between.before(name32(id))).length;
      return this.#batches(key, () => due((id) => between.before(id)), [], false, now, between);
    }
    await this.#damage.answer(this.o.records, this.#clock.now()); s.tx(() => this.#damage.settle());
    await this.#batches(key, () => (records.holdBack ? due((id) => !records.holdBack!(id)) : s.due(now_, 5000)), this.#ring.handOver(), (this.#fresh && !!this.o.records.note?.("team")) || s.get("tell") !== null, now);
    while (await this.#pack(key)) now.wrote++;
  }
  async #batches(key: Key, next: () => Uint8Array[], locks: Lock[], report: boolean, now: Visit, between?: Between): Promise<void> {
    const s = this.#s;
    for (;;) {
      const ids = next();
      if (!ids.length && !locks.length && !report) break;
      const found = (await this.o.records.get(ids.map(name32))).sort((a, b) => a.n - b.n), list: Saved[] = [];
      let bytes = 0;
      const scopes = new Set<string>();
      for (const r of found) { if (list.length && (bytes + r.bytes.length > this.limits.batch || (scopes.size >= MOST.scopes && !scopes.has(r.scope)))) break; scopes.add(r.scope); list.push(r); bytes += r.bytes.length; }
      const got = new Set(found.map((r) => r.id)), never = ids.filter((id) => !got.has(name32(id)));
      if (never.length) s.tx(() => { for (const id of never) s.inFolder(id); }); // it was in a lost file and never reached this disk
      if (!list.length && !locks.length && !report) continue;
      now.wrote++; await this.#file(key, list, locks, undefined, between);
      locks = []; report = false;
    }
  }
  /** The bytes are in the outbox, and the records off the list, in one step; only then the folder hears of it. */
  async #file(key: Key, list: Saved[], locks: Lock[], holds?: number[], between?: Between): Promise<void> {
    const s = this.#s, { keys, team } = this.o, me = keys.device(), prev = s.number("last"), everyone = keys.everyone(), older = keys.older().filter((k) => k.kid !== key.kid && (!between || between.key(k.kid)));
    const by = new Map<string, Saved[]>(), note = (scope: string) => (!holds && !between && this.o.records.note?.(scope)) || new Uint8Array(0);
    for (const r of list) { const some = by.get(r.scope); if (some) some.push(r); else by.set(r.scope, [r]); }
    const parts: Part[] = [{ note: note("team"), records: (by.get("team") ?? []).map((r) => r.bytes) }];
    for (const [scope, some] of by) if (scope !== "team") { const { key: lock, lock: said } = this.#ring.lockFor(scope); if (!locks.some((l) => l.id === said.id)) locks.push(said); parts.push({ lock, note: note(scope), records: some.map((r) => r.bytes) }); }
    if (!between) for (const r of list) if (r.tell?.length) { const { key: lock, lock: said } = this.#ring.lockTo(r.tell); locks.push(said); parts.push({ lock, note: new Uint8Array(0), records: [r.bytes] }); }
    // What this computer has read of private chats, for those in them: only when it is something new, and never a file for that alone.
    const noted = holds || between ? [] : [...new Set([...by.keys(), ...(this.o.records.apart?.() ?? [])])].flatMap((scope) => { if (scope === "team") return []; const n = note(scope), sum = b64e(sha(n)); return n.length && (by.has(scope) || s.get(`noted ${scope}`) !== sum) ? [{ scope, n, sum }] : []; });
    for (const { scope, n } of noted) if (!by.has(scope)) { const { key: lock, lock: said } = this.#ring.lockFor(scope); if (!locks.some((l) => l.id === said.id)) locks.push(said); parts.push({ lock, note: n, records: [] }); }
    if (!this.#k) this.#k = this.#leap();
    if (!holds) do this.#k++; while (this.#mine.has(fileName(me, this.#k)));
    const name = parseName(holds ? packName(me, holds[0]!, holds.at(-1)!) : fileName(me, this.#k))!, at = Math.max(0, Math.floor(this.#clock.now()));
    if (!between) s.tx(() => this.#damage.settle(list.map((r) => raw(r.id))));
    const head: Omit<Head, "v" | "parts" | "sum" | "sig"> = { ...(between ? {} : this.#damage.say()), at, sign_pub: keys.sign_pub(), prev, seen: between ? {} : s.farthest(me, (d) => this.#by(d) === "here", 100), gone: s.lostOf(me), links: older.map((k) => ({ kid: k.kid, ct: lockUnder(team, k, key, "link") })), locks, ...(holds ? { holds } : {}) };
    const bytes = sealFile({ team, name: name.path, key, door: everyone, sign: (d) => keys.sign(d), parts, head }), ids = list.map((r) => raw(r.id));
    s.tx(() => {
      s.send(name, bytes, b64e(sha(bytes)), this.#v, at, ids);
      for (const id of ids) s.inFolder(id);
      this.#ring.keep(name.path, key, undefined, { ...head, parts: [] });
      if (!between) s.unset("tell"); for (const { scope, sum } of noted) s.set(`noted ${scope}`, sum);
      if (!holds) s.set("last", this.#k);
    });
    await this.#send({ path: name.path, bytes });
  }
  /**
   * Numbers never go on where they stopped: each start leaps ahead by a random step. So a computer that lost its memory of the folder, or whose
   * disk was put back, does not use a number again for something else, even if its latest files have not come into view yet.
   */
  #leap(): number {
    let base = this.#s.highest(this.o.keys.device(), TOP); for (const p of this.#mine) { const { to } = parseName(p)!; if (to < TOP && to > base) base = to; }
    return base + LEAST_LEAP + Math.floor(this.#random() * LEAP);
  }
  /** Many files of ours in one, for those who have missed them. Nothing is taken away. */
  async #pack(key: Key): Promise<boolean> {
    const s = this.#s, me = this.o.keys.device(), L = this.limits, from: Row[] = [];
    let bytes = 0;
    for (const r of s.loose(me, L.small + 1)) { if (r.state !== "done" || from.length === L.small || (bytes += r.size) > L.pack) break; from.push(r); }
    if (from.length < 2 || (from.length < L.small && bytes <= L.pack)) return false;
    const ids = [...new Set(from.flatMap((r) => s.ids(r.path)).map(name32))], list: Saved[] = [];
    for (let i = 0; i < ids.length; i += 1000) list.push(...(await this.o.records.get(ids.slice(i, i + 1000))));
    const handed = new Map<string, Lock>();
    for (const r of from) for (const h of s.handedIn(r.path)) { const l = handed.get(h.id) ?? { id: h.id, to: [] }; l.to.push({ hint: h.hint, box: h.ct }); handed.set(h.id, l); }
    await this.#file(key, list.sort((a, b) => a.n - b.n), [...handed.values()], from.map((r) => r.from));
    return true;
  }
}
/** The system's word for what went wrong. */
const codeOf = (e: unknown): string => (e as { code?: string }).code ?? ((e as Error).name === "FolderAway" ? "AWAY" : "");
/** The files that are there, by the name they were written under; each can be there more than once. */
type Here = Map<string, SharedEntry[]>;
type Budget = { was: number; unknown: number; unexpected: number };
