// A team's records through a folder that everybody can open: Google Drive, OneDrive, Dropbox, a server (CONTRACT 8.2, docs/shared-folder.md). It works beside the direct
// lines and touches none of them: whoever is on a line gets everything there, whoever never meets anybody gets it here. Each person chooses the folder on each computer.
// This file owns when the folder is looked at, what its person is told about it, and which one it is; src/folder does the reading and writing.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import type { DeviceId, Heads, LocalStore, PersonId, SharedStorage } from "../contract.ts";
import { canonical, parseStrict } from "../codec.ts";
import { deviceIsHere, personIsHere } from "../core/evaluate.ts";
import type { FolderView } from "../../ui/source.ts";
import { Folder, FolderState, movingText, PlainFolder, systemClock, when, type Clock, type Damaged, type Problem, type ReadsStart, type Visit } from "../folder/index.ts";
import { LONGEST_FOLDER, parseName } from "../folder/names.ts";
import { keysOf, laterOf, noFolder, recordsOf, storeName, type FolderCore } from "./folder-core.ts";

export interface SharedOptions {
  /** This team's folder of LiOS on this computer, and LiOS's own, which can't be shared */ dir: string; own: string;
  computer: FolderCore; store: LocalStore; /** something new is on this disk: number it, tell the lines */ settle(): Promise<void>; /** computers with a line right now */ lines(): Iterable<DeviceId>; changed(): void; log?: (line: string) => void;
  /** tests: the clock, how often, and another storage */ clock?: Clock; beat_ms?: number; every_ms?: number; quiet_ms?: number; storage?: (path: string, aside: string) => SharedStorage & ReadsStart;
}
/** folder.json. `before`: who was out when it was chosen, so was never given it; `taken`: people whose access was taken away. */
interface Known { form: 1; path: string; before: PersonId[]; taken: PersonId[] }
const EVERY_MS = 300_000, /** with a line to everybody the folder is only the second way */ RARELY = 6, QUIET_MS = 10_000, CLOSING_MS = 3000, /** after the folder refused a file: so long nothing is put in, but never longer than from one look to the next */ REFUSED_MS = 60_000, /** a colleague's clock may be ahead by so much */ SLACK = 600_000;
/** Things that systems and sync programs put into every folder. */
const NOTHING = /^(\.|~\$|desktop\.ini$|thumbs\.db$|icon\r?$)/i;

const CLOSED = ["LiOS may not open the shared folder", "Allow it in the settings of your system, under files and folders."] as const;
const SAYS = {
  read_only: ["LiOS can only read the shared folder", "It can't put anything in. Ask whoever shared it for the right to change files in it. What you write waits here."],
  full: ["There is no room in the shared folder", "It is full, or the disk of this computer is. What you write waits here and goes out when there is room."],
  saving: ["Nothing can be put into the shared folder right now", "LiOS tries again by itself. What you write waits here."],
  silent: ["The shared folder doesn't answer right now", "LiOS tries again by itself."],
  foreign: ["This folder belongs to another team", "Choose the one your team uses. LiOS has put nothing in."],
  emptied: ["Most files are gone from the shared folder", "Put them back from its bin, or let LiOS write everything again."],
  looking: ["LiOS is reading the shared folder", ""],
  nothing: ["Nothing for this computer is in the folder yet", "It comes when LiOS is open on a colleague's computer that uses this folder."],
  held: ["LiOS only reads the shared folder for now", "It goes on when this computer has caught up with your team."],
} as const;
/** The folder itself is not there, also when it went in the middle of a save. */
const isGone = (v: Visit): boolean => ["AWAY", "ENOENT"].includes(v.failed?.code ?? "");
const list = (names: string[]): string => new Intl.ListFormat("en").format(names);

export class SharedFolder {
  #known: Known | null = null; #folder: Folder | null = null; #state: FolderState | null = null; #timer: Timer | null = null; #visiting: Promise<void> | null = null; #stopped = false; #asleep = false;
  #heads = new Map<DeviceId, Heads>(); /** when each said that, by its own clock */ #at = new Map<DeviceId, number>(); #said = new Set<DeviceId>(); #view: FolderView; #last: Visit | null = null; #broken = ""; #away = false; #why = ""; /** the folder takes nothing: no write before this. Reading goes on. */ #full = 0; /** goes up when the folder is closed or another one is chosen: a look that is still under way says nothing any more */ #turn = 0;
  /** the next whole look; no look before `#rest`; since when there is something of ours to write; when the last file of ours went in; how many records there were then; when the storage told of something */
  #next = 0; #rest = 0; #fresh = 0; #wrote = -Infinity; #size = -1; #told = 0; #alone = false;
  readonly #clock: Clock; readonly #every: number; readonly #quiet: number;
  private constructor(readonly o: SharedOptions) { this.#clock = o.clock ?? systemClock; this.#every = o.every_ms ?? EVERY_MS; this.#quiet = o.quiet_ms ?? QUIET_MS; this.#view = this.#look(); }
  /** Never throws because of the folder: a team opens without it too. */
  static async open(o: SharedOptions): Promise<SharedFolder> {
    const f = new SharedFolder(o);
    try { f.#known = JSON.parse(readFileSync(`${o.dir}/folder.json`, "utf8")) as Known; } catch { /* none chosen */ }
    if (!f.#known) await noFolder(o.computer, o.store).catch((e: Error) => o.log?.(`shared folder: ${e.message}`));
    f.#timer = setInterval(() => void f.#beat(), o.beat_ms ?? 1000); f.#draw(); return f;
  }
  get view(): FolderView { return this.#view; }

  // ---- what its person does ----
  /** Resolves when the choice is on this disk. Whether the folder is the right one is known only after the first look: until then nothing is put in. */
  async choose(path: string): Promise<void> {
    const chosen = this.#fits(path); await this.#close(); rmSync(`${this.o.dir}/folder`, { recursive: true, force: true });
    const e = this.#now(); this.#put({ form: 1, path: chosen, before: e ? [...e.now.gonePeople.keys(), ...e.early.people.keys()] : [], taken: [] }); this.#next = this.#rest = this.#full = 0; this.#draw(); void this.#beat();
  }
  /** Only for this computer. What it has put in stays there for the others. */
  async leave(): Promise<void> { rmSync(`${this.o.dir}/folder.json`, { force: true }); this.#known = null; await this.#close(); rmSync(`${this.o.dir}/folder`, { recursive: true, force: true }); await noFolder(this.o.computer, this.o.store); this.#draw(); }
  async lookNow(): Promise<void> { this.#next = this.#rest = this.#full = 0; await this.#visiting; await this.#beat(); await this.#visiting; }
  async writeAgain(): Promise<void> { this.#folder?.writeAgain(); await this.lookNow(); }
  lostFile(id: string): void { this.#folder?.noted(id); this.#draw(); }
  accessTaken(person: PersonId): void { const k = this.#known; if (k && !k.taken.includes(person)) this.#put({ ...k, taken: [...k.taken, person] }); this.#draw(); }

  /** LiOS closes, or the computer goes to sleep: what is here and not in the folder goes in now. */
  async sleep(): Promise<void> { this.#asleep = true; await Promise.race([this.#finish(), Bun.sleep(CLOSING_MS)]); }
  wake(): void { this.#asleep = false; this.#next = this.#rest = this.#full = 0; void this.#beat(); }
  async stop(): Promise<void> { if (this.#stopped) return; if (this.#timer) clearInterval(this.#timer); await this.sleep(); this.#stopped = true; await Promise.race([this.#close(), Bun.sleep(CLOSING_MS)]); }
  async #finish(): Promise<void> { await this.#visiting; if (this.#folder && this.#changed) await this.#visit(false, true); }

  #fits(path: string): string {
    if (typeof path !== "string" || !isAbsolute(path)) throw new Error("Choose a folder on this computer.");
    let real: string, names: string[]; try { real = realpathSync(path); if (!statSync(real).isDirectory()) throw new Error(); } catch { throw new Error("This folder is not there. Choose another one."); }
    if (path.length > LONGEST_FOLDER) throw new Error(`This folder lies too deep: its path has ${path.length} characters, and only ${LONGEST_FOLDER} work on every computer. Choose one with a shorter path.`);
    const own = realpathSync(this.o.own); if (`${real}${sep}`.startsWith(`${own}${sep}`)) throw new Error("This is LiOS's own folder on this computer. Choose the one you share with your team.");
    try { names = readdirSync(real); } catch { throw new Error(CLOSED.join(". ")); }
    if (!names.some((n) => parseName(n)) && names.some((n) => !NOTHING.test(n))) throw new Error("There are other things in this folder. Make an empty folder only for this team, share it with everybody in the team, and choose that one.");
    return path;
  }
  #put(k: Known): void { const f = `${this.o.dir}/folder.json`; mkdirSync(this.o.dir, { recursive: true, mode: 0o700 }); writeFileSync(`${f}.new`, JSON.stringify(k), { flush: true, mode: 0o600 }); renameSync(`${f}.new`, f); this.#known = k; }

  // ---- when ----
  #now() { const { set } = this.o.computer; return set.has(set.team) ? set.now : null; }
  /** This computer knows that it is out: there is nothing in the folder for it any more, and nobody wants anything of it. */
  get #out(): boolean { const e = this.#now(), { me, held } = this.o.computer; return !!e && !held && e.now.deviceOwner.has(me) && !deviceIsHere(e, me); }
  get #changed(): boolean { return this.o.computer.set.size !== this.#size; }
  /** Every other computer of the team is on a line. */
  get #together(): boolean { const e = this.#now(); if (!e) return false; const on = new Set(this.o.lines()), others = [...e.now.deviceOwner.keys()].filter((d) => d !== this.o.computer.me && deviceIsHere(e, d)); return others.length > 0 && others.every((d) => on.has(d)); }
  async #beat(): Promise<void> {
    if (this.#stopped || this.#asleep || this.#visiting || !this.#known || this.#out || this.o.computer.held?.why === "other machine") return;
    const now = this.#clock.now(), every = this.#every * (this.#together ? RARELY : 1), alone = [...this.o.lines()].length === 0; if (alone && !this.#alone) this.#next = 0; this.#alone = alone; // the last line has ended: from now on this is the way
    if (now < this.#rest) return;
    if (!this.#changed) this.#fresh = 0; else this.#fresh ||= now;
    if (!this.#folder?.told) this.#told = 0; else this.#told ||= now;
    if (now >= this.#next) return this.#visit(true, now >= this.#full);
    if (this.#fresh && this.#state?.get("ours") === "yes" && !this.o.computer.held && now >= Math.max(this.#full, this.#fresh + this.#quiet, this.#wrote + every)) return this.#visit(false, true); // a file for each word would drown the sync program
    if (this.#told && now >= this.#told + this.#quiet) return this.#visit(false, false); // reading makes no file
  }
  #visit(full: boolean, write: boolean): Promise<void> {
    if (this.#visiting) return this.#visiting; const turn = this.#turn, over = () => turn !== this.#turn;
    const p: Promise<void> = this.#go(full, write, over).catch((e: Error) => { if (over()) return; this.o.log?.(`shared folder: ${e.stack ?? e.message}`); this.#broken = e.message; this.#rest = this.#clock.now() + 60_000; }).finally(() => { if (over()) return; this.#visiting = null; this.#draw(); });
    return (this.#visiting = p);
  }
  async #go(full: boolean, write: boolean, over: () => boolean): Promise<void> {
    const { computer } = this.o, f = this.#folder ?? (await this.#open()), s = this.#state!, began = this.#clock.now(), size = computer.set.size, held = !!computer.held; this.#said.clear();
    if (held && s.get("held since") === null) s.tx(() => s.set("held since", began)); else if (!held && s.get("held since") !== null) s.tx(() => s.unset("held since"));
    const v = await f.visit({ full, write: write && !held && s.get("ours") === "yes" }), end = this.#clock.now(); if (over()) return; this.#broken = ""; const why = v.failed ? `${v.failed.code || "no code"}: ${v.why}` : v.why ?? ""; if (why !== this.#why) { this.#why = why; this.o.log?.(`shared folder: ${why || "it goes on"}`); }
    const nothing = v.failed?.saving && !isGone(v), kept = !write && !v.failed && this.#last?.failed?.saving ? { failed: this.#last.failed } : {}; // reading does not show that the folder takes something again
    if (full || v.waitMs || !this.#last) this.#last = { ...v, ...kept }; else { const { failed: _, blocked, ...last } = this.#last, now = write ? v.blocked : blocked; this.#last = { ...last, ...kept, waitMs: 0, ...(write ? { held: v.held } : {}), ...(now ? { blocked: now } : {}) }; } // a short look sees less, so it only corrects what it knows better
    const pause = Math.max(this.#every * (this.#together ? RARELY : 1), nothing ? 0 : 50 * (end - began)); // a very big folder is not looked at all the time; one that refuses a file only takes long because it is asked twice
    if (nothing) { this.#full = end + Math.min(this.#every, REFUSED_MS); if (full) this.#next = end + pause; } else if (v.waitMs) this.#rest = end + v.waitMs; else if (full) this.#next = end + pause;
    if (v.wrote) this.#wrote = end;
    if (this.#away && !v.waitMs) { this.#away = false; f.close(); this.#folder = null; } else this.#away = isGone(v); // it is back: it has to be watched anew
    const first = s.get("ours") !== "yes" && !v.waitMs && this.#isOurs(s); if (first) s.tx(() => s.set("ours", "yes"));
    const since = s.number("held since"), e = this.#now(), { me } = computer;
    // What does not open counts if it is this computer's own, or of a computer that is in and really there: another file speaks of it, or it may still be on its way. Anybody can put junk under any name.
    const counts = (p: Problem) => p.why !== "waits" && (p.device === me || (!!e && deviceIsHere(e, p.device) && (p.named || p.tries < 3))), whole = full && !v.waitMs && !v.left && !v.problems.some(counts);
    for (const d of this.#said) await computer.heardInFolder(d, this.#heads.get(d)!, false);
    if (held && whole) for (const [d, heads] of this.#heads) if ((this.#at.get(d) ?? 0) >= since) await computer.heardInFolder(d, heads, true); // said since this disk came back, so it is no memory of the disk itself
    if (v.own && !v.waitMs && s.get("ours") === "yes") await computer.folderRead();
    else if (full && !v.waitMs && s.get("ours") !== "yes" && this.#now() && !s.odds().some((x) => x.why === "not read")) await computer.withoutFolder(); // another team's folder: nothing of ours can lie there
    if (write && !v.waitMs && !v.blocked) this.#size = size; else if (this.#fresh) this.#fresh = end;
    if (v.fresh || full) await this.o.settle();
    if (v.fresh) this.o.changed(); if (first) this.#next = 0; // now it may write
  }
  async #open(): Promise<Folder> {
    const { computer, store, dir } = this.o, { path } = this.#known!, aside = `${dir}/folder/aside`; mkdirSync(aside, { recursive: true, mode: 0o700 });
    const s = (this.#state ??= FolderState.open(`${dir}/folder/state.db`)), name = await storeName(computer, store, !!computer.held || s.number("cursor") > computer.set.size);
    const storage = (this.o.storage ?? ((p, a) => new PlainFolder(p, a)))(path, aside), before = s.get("ours"), was = s.get("store");
    const f = (this.#folder = new Folder({ team: computer.set.team, storage, state: s, keys: keysOf(computer), clock: this.#clock, records: recordsOf(computer, name, (d, heads, at) => this.#hear(d, heads, at)) }));
    if (was !== name && before) s.tx(() => s.set("ours", before)); // the folder is the same, only this disk is another
    this.#said.clear(); this.#heads.clear(); this.#at.clear(); for (const { k, v } of s.like("heads ")) { const d = k.slice(6); this.#at.set(d, s.number(`said ${d}`)); this.#heads.set(d, parseStrict(new TextEncoder().encode(v)) as Heads); this.#said.add(d); }
    for (const d of this.#said) await computer.heardInFolder(d, this.#heads.get(d)!, false); return f;
  }
  /** Whether that time can be true is asked once, now that the file is read first: later on a time that lay in the future would look like one of today. */
  #hear(d: DeviceId, heads: Heads, said: number): void { const at = said <= this.#clock.now() + SLACK ? said : 0; this.#at.set(d, at); const h = laterOf(laterOf(this.o.computer.reports.get(d), this.#heads.get(d) ?? heads), heads); this.#heads.set(d, h); this.#said.add(d); this.#state!.tx(() => { this.#state!.set(`heads ${d}`, new TextDecoder().decode(canonical(h))); this.#state!.set(`said ${d}`, at); }); }
  /** A look that hangs on a slow file is not waited for: it finds its memory closed and ends. */
  async #close(): Promise<void> { const f = this.#folder, s = this.#state; await Promise.race([this.#visiting, Bun.sleep(CLOSING_MS)]); this.#turn++; this.#visiting = null; f?.close(); s?.close(); this.#folder = this.#state = this.#last = null; this.#size = -1; this.#broken = ""; this.#away = false; }
  /** Is it this team's folder? Something in it opens here, or it is by somebody of the team, or it is empty. */
  #isOurs(s: FolderState): boolean { const e = this.#now(), all = s.odds(); return s.writers().length > 0 || !!e && (!all.length || all.some((x) => x.why !== "not read" && (e.now.deviceOwner.has(x.device) || e.now.goneDevices.has(x.device)))); }

  // ---- what is said ----
  #draw(): void { const v = this.#look(); if (JSON.stringify(v) !== JSON.stringify(this.#view)) { this.#view = v; this.o.changed(); } }
  #look(): FolderView {
    const k = this.#known, e = this.#now(), out: FolderView = { path: k?.path ?? null, state: "none", title: "", text: "", more: [], people: [], lost: [], access: [] }; if (!k || this.#out) return out;
    const s = this.#state, f = this.#folder, v = this.#last, now = this.#clock.now(), { me, held } = this.o.computer, name = (p: PersonId | null) => (p && (e?.now.people.get(p)?.name ?? e?.now.gonePeople.get(p)?.was.name)) || "somebody";
    const say = (state: FolderView["state"], [title, text]: readonly [string, string]) => { Object.assign(out, { state, title, text }); if (!["ok", "looking", "reading"].includes(state)) out.wrong = true; };
    if (e) {
      const mine = e.now.deviceOwner.get(me), last = new Map<PersonId, number>(); if (f) for (const c of f.news().computers) { const p = e.now.deviceOwner.get(c.device); if (p && c.at !== null) last.set(p, Math.max(last.get(p) ?? 0, c.at)); }
      out.people = [...e.now.people.values()].filter((p) => p.person !== mine && personIsHere(e, p.person)).map((p) => ({ id: p.person, name: p.name, last: last.has(p.person) ? new Date(last.get(p.person)!).toISOString() : null }));
      if (["owner", "admin"].includes(e.now.people.get(mine ?? "")?.role ?? "")) out.access = [...new Set([...e.now.gonePeople.keys(), ...e.early.people.keys()])].filter((p) => p !== mine && !k.before.includes(p) && !k.taken.includes(p))
        .map((p) => ({ id: p, name: name(p), text: `${name(p)} is out of the team and can't read anything new, but can still open the folder itself: delete files in it, and see when your team works. Take ${name(p)} off it where the folder was shared: in Google Drive, OneDrive, Dropbox or on your server. LiOS can't do that for you.` }));
    }
    const code = v?.failed?.code ?? "", denied = ["EACCES", "EPERM", "EROFS"].includes(code);
    if (this.#broken) say("trouble", SAYS.silent);
    else if (!v || !s || !f) say("looking", SAYS.looking);
    else if (v.failed && (!v.failed.saving || isGone(v))) { if (isGone(v)) say("away", ["The shared folder is not there", `${k.path} can't be found. If it is on a drive or a server, connect it. If it was moved, choose it again. LiOS goes on looking for it.`]); else if (denied) say("closed", CLOSED); else say("trouble", SAYS.silent); }
    else if (v.waitMs && !v.failed?.saving) say("trouble", SAYS.silent);
    else if (s.get("ours") !== "yes") { if (e && s.odds().some((x) => x.why !== "not read")) say("foreign", SAYS.foreign); else say("looking", e ? SAYS.looking : SAYS.nothing); }
    else if (v.blocked === "emptied") say("emptied", SAYS.emptied);
    else if (v.failed) { if (denied) say("read_only", SAYS.read_only); else if (["ENOSPC", "EDQUOT", "EFBIG"].includes(code)) say("full", SAYS.full); else say("trouble", SAYS.saving); }
    else if (held) say("reading", SAYS.held);
    else say("ok", ["", ""]);
    if (!f || !s || !v || ["foreign", "looking"].includes(out.state)) return out;
    const shut = new Set(s.odds().filter((x) => x.why === "closed").map((x) => x.path)), all = f.damaged(), closed = all.filter((d) => shut.has(d.path)), damaged = all.filter((d) => !shut.has(d.path));
    if (closed.length && out.state === "ok") say("locked", ["New files in the shared folder don't open here", `Since ${when(Math.min(...closed.map((d) => d.since)), now)}. Either a colleague's computer has to be on once more, or you are no longer in the team. Ask ${name(e?.now.owner ?? null)}.`]);
    out.more.push(...damagedText(damaged.filter((d) => d.kind === "damaged_file"), name));
    out.lost = damaged.filter((d) => d.kind === "lost_file").map((d) => ({ id: d.path, text: `One file from ${name(d.from)} in the shared folder is lost. Nobody who uses this folder has it any more. Ask ${name(d.from)} what is missing since ${when(d.since, now)}.` }));
    const still = out.state === "ok" ? movingText(f.moving(), now) : null; if (still) out.more.push(still);
    if (held) for (const c of f.news().computers) if (c.clockAhead && e && deviceIsHere(e, c.device)) out.more.push(`The clock of ${name(e.now.deviceOwner.get(c.device) ?? null)}'s computer is ahead, so LiOS can't tell what is new from there. Ask ${name(e.now.deviceOwner.get(c.device) ?? null)} to set it right.`);
    const lacks = this.o.computer.writer.lacks(now), who = [...new Set((lacks?.by ?? []).map((d) => name(e?.now.deviceOwner.get(d) ?? null)))];
    if (lacks) out.more.push(`Something this computer wrote earlier is missing here${who.length ? `, and the shared folder says that ${list(who)} ${who.length === 1 ? "has" : "have"} it` : ""}. What you write waits here until it has come.`);
    if (v.held) out.more.push(`${v.held === 1 ? "1 change waits" : `${v.held} changes wait`} here until you have chosen.`);
    return out;
  }
}
function damagedText(all: Damaged[], name: (p: PersonId | null) => string): string[] {
  if (!all.length) return []; const asked = [...new Set(all.flatMap((d) => (d.asked ? [name(d.asked)] : [])))], one = all.length === 1;
  const who = all.some((d) => !d.asked) ? "Everyone who has " + (one ? "it" : "them") + " is asked" : asked.length === 1 ? `${asked[0]}'s computer is asked` : `The computers of ${list(asked)} are asked`;
  return [`${one ? "One file in the shared folder is" : `${all.length} files in the shared folder are`} damaged. ${who} to write ${one ? "it" : "them"} again.`];
}
