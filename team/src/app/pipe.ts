// Between LiOS-Surf and the helper: one JSON object per line, both ways, no port (docs/INTO-LIOS-PI.md, 2). `t` says what a line is; a line with an `id`
// gets an `answer`. host/pipe.json says which there are, for both sides. Whoever writes waits while the other does not read. Keys go through here and into the Keychain, never into a file.
import type { Ai, AiAnswer } from "./doc-ai.ts";
import { CHANGED, isProven, scriptProven, type Proven } from "../link/proven.ts";
import { mkdirSync, readdirSync } from "node:fs";
import PIPE from "../../host/pipe.json";
import type { RoomView } from "../../ui/source.ts";
import { erase, erasing } from "./erase.ts";
import { packKeys, unpackKeys, type PackedKeys } from "./keys.ts";
import { misfit } from "./pipe-fits.ts";
import type { ToHelper, ToPi } from "./pipe-lines.ts";
import { Place, PlaceDamaged, type PlaceOptions } from "./place.ts";
import { call, folderCall, isFolderCall, News, partsOf } from "./window.ts";

export type { ToHelper, ToPi } from "./pipe-lines.ts";
/** LiOS-Surf and the helper come in one update: if the versions differ, only a restart helps. */
export const VERSION = PIPE.version, LINE_MAX = PIPE.longest_line;

/** Lines out of any pieces of a pipe. A line that is too long ends it: nothing after it can be trusted. */
export async function* linesOf(input: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  let have: Uint8Array[] = [], size = 0;
  for await (const chunk of input) for (let at = 0; at < chunk.length;) {
    const end = chunk.indexOf(10, at), to = end < 0 ? chunk.length : end; have.push(chunk.slice(at, to)); size += to - at; at = to + 1;
    if (size > LINE_MAX) throw new Error("a line is too long");
    if (end >= 0) { const line = Buffer.concat(have).toString("utf8"); have = []; size = 0; if (line.trim()) yield line; }
  }
}
/** Writes one line after the other; each resolves when the pipe has taken it. */
export class LineWriter {
  #last: Promise<unknown> = Promise.resolve(); waiting = 0;
  constructor(private write: (bytes: Uint8Array) => Promise<unknown>) {}
  text(line: string): Promise<void> {
    const bytes = Buffer.from(`${line}\n`); if (bytes.length > LINE_MAX) return Promise.reject(new Error("a line is too long"));
    this.waiting++; const done = this.#last.then(() => this.write(bytes)).finally(() => { this.waiting--; }); this.#last = done.catch(() => {}); return done.then(() => {});
  }
  idle(): Promise<unknown> { return this.#last; }
}

/** Did this computer sleep since the last look? The clock on the wall goes on meanwhile; the program's own stands still, or no tick comes. Once too often does no harm: everybody is asked whether he is there. */
export class SleepClock {
  #wall: number; #own: number;
  constructor(private wall: () => number = Date.now, private own: () => number = () => performance.now()) { this.#wall = wall(); this.#own = own(); }
  slept(): boolean { const w = this.wall(), o = this.own(), gone = w - this.#wall, mine = o - this.#own; this.#wall = w; this.#own = o; return gone > 5000 || gone - mine > 2000; }
}

export interface HelperOptions { /** tests: another address server */ server?: string; program: string; worker?: string; bind?: string[]; here?: boolean; /** tests */ shared?: PlaceOptions["shared"]; log?: (line: string) => void; /** a line came that host/pipe.json does not have: what is wrong with it, without its words */ odd?: (what: string) => void; /** ends the process */ exit(code: number): void }
interface Seat { place: Place; news: News; room?: string; busy: boolean; again: boolean; notes: boolean }
export class Helper {
  #seats = new Map<string, Seat>(); #folder = ""; #machine: string | undefined; #out: LineWriter; #saves = new Map<string, { ok: () => void; no: (e: Error) => void }>(); #n = 0; #online: boolean | null = null; #find = true; #ended = false; /** started only if it is the one LiOS-Surf means */ #program: string | Proven; #worker: string | undefined; #clock = new SleepClock(); #timer: Timer | null = null; /** questions to the AI that LiOS-Surf has not answered yet */ #asks = new Map<number, { ok: (a: AiAnswer) => void; no: (e: Error) => void }>(); readonly #ai: Ai = { name: "AI", answer: ({ stop, ...what }) => new Promise((ok, no) => { const n = ++this.#n; this.#asks.set(n, { ok, no }); stop.addEventListener("abort", () => { if (this.#asks.delete(n)) void this.#say({ t: "ai_stop", n }); }); void this.#say({ t: "ask_ai", n, what }); }) }; /** teams that did not open because their data is damaged, with their keys, until their person says what to do */ #damaged = new Map<string, PackedKeys>();
  constructor(out: LineWriter, private o: HelperOptions) { this.#out = out; this.#program = o.program; this.#worker = o.worker; }
  /** Reads until LiOS-Surf stops it or is gone. */
  async run(input: AsyncIterable<Uint8Array>): Promise<void> {
    try { for await (const line of linesOf(input)) { if (this.#ended) break; if (this.#out.waiting > 64) await this.#out.idle(); void this.#take(line); } } catch { await this.#say({ t: "trouble", text: "LiOS and its team part no longer understand each other. LiOS starts it again." }); }
    if (!this.#ended) await this.#stop(0);
  }
  #say(m: ToPi): Promise<void> { return this.#out.text(JSON.stringify(m)).catch(() => {}); }
  async #take(line: string): Promise<void> {
    let m: ToHelper; try { m = JSON.parse(line) as ToHelper; } catch {
      // Who asked would wait for ever. Only the number is taken from it, and nothing of it is said.
      this.o.odd?.("a line that is none"); const id = /^\{"t":"\w+","id":(\d{1,15}),/.exec(line)?.[1]; if (id) await this.#say({ t: "answer", id: Number(id), error: "LiOS and its team part did not understand each other. Try again." }); return;
    } if (typeof m !== "object" || m === null) return;
    const wrong = m.t === "start" && m.version !== VERSION ? "" : misfit("to_helper", m); // another version may speak otherwise, and is told so
    if (wrong) { this.o.odd?.(wrong); if (typeof (m as { id?: unknown }).id === "number") await this.#say({ t: "answer", id: (m as { id: number }).id, error: "LiOS asked its team part something it doesn't know." }); return; }
    if (m.t === "ai_answer") { const a = this.#asks.get(m.n); this.#asks.delete(m.n); if (m.error === undefined) a?.ok({ ...(m.say === undefined ? {} : { say: m.say }), ...(m.edits === undefined ? {} : { edits: m.edits as AiAnswer["edits"] }) }); else a?.no(new Error(m.error)); return; }
    if (m.t === "keys_saved") { const key = `${m.team} ${m.n}`, s = this.#saves.get(key); this.#saves.delete(key); if (m.error === undefined) s?.ok(); else s?.no(new Error("The keys can't be saved in the Keychain. Unlock it and try again.")); return; }
    let answer: { result?: unknown; error?: string }; try { answer = { result: (await this.#do(m)) ?? null }; } catch (e) { answer = { error: (e as Error).message }; }
    if (m.id !== undefined) await this.#out.text(JSON.stringify({ t: "answer", id: m.id, ...answer } satisfies ToPi)).catch(() => this.#say({ t: "answer", id: m.id!, error: "The answer is too long." }));
    if (m.t === "stop" || (m.t === "start" && answer.error)) await this.#stop(0);
  }
  async #do(m: Exclude<ToHelper, { t: "keys_saved" | "ai_answer" }>): Promise<unknown> {
    if (m.t === "start") { this.#find = m.find_address !== false; if (typeof m.machine === "string" && m.machine) this.#machine = m.machine; if (this.#folder) throw new Error("started already"); this.#prove(m.link_sum, m.worker_sum); return this.#start(m.version, m.folder, m.keys); }
    if (m.t === "settings") { this.#find = m.find_address !== false; return null; }
    if (m.t === "stop") return null;
    if (!this.#folder) throw new Error("not started");
    if (m.t === "backIn") { const at = this.#waiting()?.place.start; if (!at) throw new Error("not on the way back"); await at.backIn(...m.people.map(String)); return null; }
    if (m.t === "create" || m.t === "join" || m.t === "comeBack") {
      const seat = this.#waiting() ?? this.#sit(Place.begin(this.#options(crypto.randomUUID()))), { place } = seat; this.#tell(seat);
      if (m.t === "comeBack") { await place.start!.comeBack(m.way, m.key); return { team: place.slot }; }
      if (m.t === "join") { await place.start!.join(m.invitation, m.name); return { team: place.slot }; }
      await place.start!.create(m.company, m.name); return { team: place.slot };
    }
    if (m.t === "rescue" || m.t === "rescueDone") { const place = this.#seats.get(m.team)?.place; if (!place) throw new Error("no such team here"); if (m.t === "rescue") return { key: place.rescue, ...(place.swapping ? { again: true } : {}) }; await place.rescueDone(); return null; }
    if (m.t === "nextOwner" || m.t === "handOver") { const place = this.#seats.get(m.team)?.place; if (!place) throw new Error("no such team here"); if (m.t === "nextOwner") return { text: await place.nextOwner() }; await place.handOver(m.person, m.text, m.key); return null; }
    if (m.t === "newRescue") { const place = this.#seats.get(m.team)?.place; if (!place) throw new Error("no such team here"); place.newRescue(m.old); return null; }
    if (m.t === "newAnswer") { await this.#waiting()?.place.start!.newAnswer(); return null; }
    if (m.t === "stopJoin") { await this.#waiting()?.place.start!.stopJoin(); return null; }
    if (m.t === "sleep" || m.t === "wake") { await Promise.all([...this.#seats.values()].map((s) => (m.t === "sleep" ? s.place.sleep() : s.place.wake()))); return null; }
    if (m.t === "online") { this.#online = m.yes; for (const s of this.#seats.values()) s.place.online(this.#online); return null; }
    if (m.t === "repair") {
      const keys = this.#damaged.get(m.team); if (!keys) throw new Error("There is nothing to repair for this team."); this.#damaged.delete(m.team); // a second press finds nothing to do
      try { this.#tell(this.#sit(await Place.repair(this.#options(m.team), unpackKeys(keys)))); return null; } catch (e) { this.#damaged.set(m.team, keys); throw e; }
    }
    const seat = this.#seats.get(m.team); if (!seat) throw new Error("This team is not on this computer.");
    if (m.t === "look") { if (m.room === undefined) delete seat.room; else { seat.room = m.room; seat.news.forget(`room:${seat.room}`); } this.#tell(seat); return null; }
    if (isFolderCall(m.call)) { await folderCall(seat.place.folder, m.call, m.with[0]); this.#tell(seat); return null; }
    if (!seat.place.team) throw new Error("The team is still being fetched.");
    const result = await call(seat.place.team, null, m.call, m.with); this.#tell(seat); return result;
  }
  /** Before anything is opened, and before a key goes anywhere. */
  #prove(link?: string, worker?: string): void {
    if (link !== undefined) { this.#program = { path: this.o.program, sha256: link }; if (!isProven(this.#program)) throw new Error(CHANGED); }
    if (worker !== undefined && this.o.worker !== undefined) this.#worker = scriptProven({ path: this.o.worker, sha256: worker });
    if (link === undefined || (worker === undefined && this.o.worker !== undefined)) this.o.odd?.("no sums of lios-link and worker.js: they are started as they are");
  }
  async #start(version: number, folder: string, keys: Record<string, PackedKeys>): Promise<unknown> {
    if (this.#folder) throw new Error("started already"); if (version !== VERSION) throw new Error("LiOS needs a restart to finish its update.");
    this.#folder = folder; mkdirSync(`${folder}/team`, { recursive: true, mode: 0o700 });
    for (const s of readdirSync(`${folder}/team`)) if (erasing(`${folder}/team/${s}`)) await erase(`${folder}/team/${s}`, this.#options(s).forget).catch((e: Error) => this.#say({ t: "trouble", team: s, text: e.message })); // begun last time; not opened, also if it can't be finished now
    const slots = readdirSync(`${folder}/team`).filter((s) => Place.has(folder, s) && !erasing(`${folder}/team/${s}`));
    const teams = await Promise.all(slots.map(async (team) => { try { this.#tell(this.#sit(await Place.open(this.#options(team), keys[team] ? unpackKeys(keys[team]) : null))); return { team }; } catch (e) { const damaged = e instanceof PlaceDamaged && !!keys[team]; if (damaged) this.#damaged.set(team, keys[team]!); return { team, error: (e as Error).message, ...(damaged ? { damaged: true } : {}) }; } }));
    this.#timer = setInterval(() => { if (this.#clock.slept()) for (const s of this.#seats.values()) void s.place.wake(); }, 500); // LiOS-Surf need not say so
    return { version: VERSION, teams };
  }
  #options(slot: string): PlaceOptions {
    const { bind, here, log } = this.o, program = this.#program, worker = this.#worker; return { folder: this.#folder, slot, program, ...(this.#machine ? { machine: this.#machine } : {}), ...(worker ? { worker } : {}), ...(bind ? { bind } : {}), ...(here ? { here } : {}), ...(log ? { log } : {}), ...(this.o.shared ? { shared: this.o.shared } : {}),
      save: (k) => this.#keychain(slot, (n) => ({ t: "save_keys", team: slot, n, keys: packKeys(k) })), forget: () => this.#keychain(slot, (n) => ({ t: "forget_keys", team: slot, n })),
      gone: () => { this.#seats.delete(slot); void this.#say({ t: "news", team: slot, part: "gone", value: true }); }, find_address: () => this.#find, ...(this.o.server !== undefined ? { server: this.o.server } : {}),
      changed: () => { const s = this.#seats.get(slot); if (s) this.#tell(s); },
      trouble: (text, final) => { void this.#say({ t: "trouble", team: slot, text }).then(() => { if (final) this.o.exit(75); }); } };
  }
  /** Resolves when LiOS-Surf says that the Keychain has done it. */
  #keychain(slot: string, line: (n: number) => ToPi): Promise<void> { return new Promise<void>((ok, no) => { const n = ++this.#n; this.#saves.set(`${slot} ${n}`, { ok, no }); void this.#say(line(n)); }); }
  /** The one place that is in no team yet. */
  #waiting(): Seat | null { return [...this.#seats.values()].find((s) => s.place.start) ?? null; }
  #sit(place: Place): Seat { const s: Seat = { place, news: new News(), busy: false, again: false, notes: false }; this.#seats.set(place.slot, s); if (this.#online !== null) place.online(this.#online); return s; }
  /** What is new, one part a line. While LiOS-Surf does not read, nothing piles up: the next round has the newest state. */
  #tell(s: Seat): void {
    if (this.#seats.get(s.place.slot) !== s) return; s.again = true; if (s.busy) return; s.busy = true;
    void (async () => {
      while (s.again && !this.#ended && this.#seats.get(s.place.slot) === s) {
        s.again = false; const { team } = s.place, { slot } = s.place;
        if (team) team.docs.ai = this.#ai;
        if (team && !s.notes) { s.notes = true; await this.#say({ t: "news", team: slot, part: "notes", value: team.allNotes() }); }
        for (const n of s.news.next(partsOf(team, s.place.view, s.room, s.place.folder))) await this.#out.text(`{"t":"news","team":"${slot}","part":${JSON.stringify(n.part)},"value":${fit(n.part, n.value, n.text)}}`);
      }
    })().catch(() => {}).finally(() => { s.busy = false; if (s.again && !this.#ended) this.#tell(s); });
  }
  async #stop(code: number): Promise<void> {
    if (this.#ended) return; this.#ended = true; if (this.#timer) clearInterval(this.#timer);
    for (const s of this.#saves.values()) s.no(new Error("LiOS is closing."));
    await Promise.race([Promise.all([...this.#seats.values()].map((s) => s.place.stop().catch(() => {}))), Bun.sleep(8000)]); await Promise.race([this.#out.idle(), Bun.sleep(500)]); this.o.exit(code);
  }
}
/** A part that does not fit in a line: of a room the newest messages, of anything else the reason. */
function fit(part: string, value: unknown, text: string): string {
  const room = Buffer.byteLength(text) <= LINE_MAX - 1000 ? null : part.startsWith("room:") ? (value as RoomView) : undefined; if (room === null) return text;
  if (room?.messages) for (let n = room.messages.length >> 1; n > 0; n >>= 1) { const less = JSON.stringify({ ...room, messages: room.messages.slice(-n), older: "elsewhere" } satisfies RoomView); if (Buffer.byteLength(less) <= LINE_MAX - 1000) return less; }
  return JSON.stringify({ failed: "This is too big to show at once." });
}
