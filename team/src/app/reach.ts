// Where the computers of the team can be reached (CONTRACT 10, `reach`). Each computer says it for itself and signs it; the others only pass it on,
// so nobody can send the whole team dialling somewhere else. Never a record: it proves nothing and decides nothing. The key of whoever
// answers is proved by the link before a byte of the team goes out.
import { b64e, canonical, concat, parseStrict, tag } from "../codec.ts";
import type { B64, DeviceId, LocalStore, TeamId } from "../contract.ts";
import { b32, b64sig, fits, from, list, text } from "../core/fields.ts";
import { verify } from "../core/records.ts";

export interface Reach { device: DeviceId; at: string[]; n: number; sig: B64 }
export interface ReachMessage { t: "reach"; list: Reach[] }
export const REACH_MAX = 300, REACH_BYTES = 1000, REACH_ADDRESSES = 4, REACH_PAUSE_MS = 60_000;
const FILE = "reach";

export const reachData = (team: TeamId, r: Omit<Reach, "sig">): Uint8Array => concat(tag("reach"), canonical({ team, device: r.device, at: r.at, n: r.n }));
const V4 = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
/** An address of one computer, `ip:port`. Not this very computer, not many at once, not one that only means something on a cable. Private ones are needed at home. */
export function dialable(a: string, here = false): boolean {
  const m = /^(?:\[([0-9a-f:.]{2,45})\]|([0-9.]{7,15})):([1-9]\d{0,4})$/.exec(a); if (!m || Number(m[3]) > 65535) return false;
  if (m[2]) { const p = V4.exec(m[2])?.slice(1).map(Number); if (!p || p.some((x) => x > 255)) return false; return p[0] === 127 ? here : p[0]! > 0 && p[0]! < 224 && !(p[0] === 169 && p[1] === 254) && p[3] !== 255; }
  let v6: string; try { v6 = new URL(`http://[${m[1]}]/`).hostname.slice(1, -1); } catch { return false; } // written in its one shortest way
  return v6 === "::1" ? here : !/^(::|::ffff:.*|fe[89ab].:.*|ff..?:.*|ff...:.*|64:ff9b:.*)$/.test(v6);
}
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[f[cd])/;
/** The four that help most: from outside first, then those inside. */
export const best = (all: string[], here = false): string[] => { const ok = [...new Set(all)].filter((a) => dialable(a, here)), out = ok.filter((a) => !PRIVATE.test(a)), inside = ok.filter((a) => PRIVATE.test(a)); const few = out.slice(0, Math.max(2, REACH_ADDRESSES - inside.length)); return [...few, ...inside].slice(0, REACH_ADDRESSES); };

const one = (v: unknown): v is Reach => fits(v, { must: { device: b32, at: list(text, 0, REACH_ADDRESSES), n: from(1), sig: b64sig } }) && canonical(v).length <= REACH_BYTES;
export const isReach = (m: unknown): m is ReachMessage => fits(m, { must: { t: (t) => t === "reach", list: list(() => true, 0, REACH_MAX) } });

/** What the book has to ask about the team. `key`: null when the computer is out. */
export interface Members { key(d: DeviceId): B64 | null; confirmed(d: DeviceId): boolean }
export class ReachBook {
  /** Where each was when it last proved its key on a line: that address is really its own. */
  readonly #was = new Map<DeviceId, string>();
  readonly #all = new Map<DeviceId, Reach>(); #taken = new Map<DeviceId, number>(); /** came too soon after the last one: looked at when its minute is over */ #soon = new Map<DeviceId, Reach>();
  #highest = 0; #said = -Infinity; #mine: string[] = []; #dirty = false; /** says it once after every start: others may have given up calling */ #anew = true;
  /** `sign`: with this computer's device key. */
  constructor(private team: TeamId, readonly me: DeviceId, private sign: (d: Uint8Array) => Uint8Array, private members: Members, private store: LocalStore, private clock: () => number = () => performance.now(), private here = false) {}
  async open(): Promise<this> {
    try { const f = await this.store.readFile(FILE), v = f && (parseStrict(f) as { n: number; list: Reach[]; was?: [DeviceId, string][] }); if (v) { for (const [d, at] of v.was ?? []) this.#was.set(d, at); this.#highest = v.n; for (const r of v.list) if (one(r) && this.#true(r)) this.#all.set(r.device, r); } } catch { /* only hints: without them the invitation's addresses remain */ }
    return this;
  }
  async save(): Promise<void> { if (!this.#dirty) return; this.#dirty = false; await this.store.writeAtomic(FILE, canonical({ n: this.#highest, list: [...this.#all.values()], was: [...this.#was] })); }
  #true(r: Reach): boolean { const key = this.members.key(r.device); return key !== null && verify(reachData(this.team, r), r.sig, key); }

  /** After sleep: say it again, also if nothing changed. */
  again(): void { this.#anew = true; }
  /** This computer can be reached there now. */
  reachedAt(at: string[]): void { this.#mine = best(at, this.here); }
  at(d: DeviceId): string[] { return (this.members.key(d) && this.#all.get(d)?.at.filter((a) => dialable(a, this.here))) || []; }
  /** Its line stands, and it is seen there. */
  cameFrom(d: DeviceId, at: string): void { if (this.#was.get(d) !== at) { this.#was.set(d, at); this.#dirty = true; } }
  /** Its own for sure, so it may be called there for as long as it takes. Its word often lacks this one: from inside nobody sees his outside address, and he forgets it when the line ends. */
  was(d: DeviceId): string | null { const at = this.#was.get(d); return at && this.members.key(d) && dialable(at, this.here) ? at : null; }
  known(): DeviceId[] { return [...new Set([...this.#all.keys(), ...this.#was.keys()])].filter((d) => d !== this.me && this.members.key(d) !== null); }

  /** Everything for a computer that has just connected, also what it once said itself: after an old disk it learns its number from that. */
  everything(): Reach[] { this.#clean(); return [...this.#all.values()].filter((r) => r.device === this.me || this.members.confirmed(r.device)).slice(0, REACH_MAX); }
  /** What `peer`, a computer of the team, says. Returns what is new and may be passed on. */
  take(peer: DeviceId, said: unknown[]): Reach[] {
    if (this.members.key(peer) === null) return [];
    for (const r of said.slice(0, REACH_MAX)) {
      if (!one(r) || (r.device !== peer && !this.members.confirmed(peer))) continue; // whom nobody has confirmed yet speaks only for itself
      if (r.device === this.me) { this.#echo(r); continue; }
      const have = Math.max(this.#all.get(r.device)?.n ?? 0, this.#soon.get(r.device)?.n ?? 0); if (r.n <= have || !this.#true(r)) continue;
      this.#soon.set(r.device, r);
    }
    return this.#due();
  }
  /** This computer's own word comes back. If it is newer than what this disk knows, or another one with the same number, the disk was put back: the next word gets a higher number. */
  #echo(r: Reach): void {
    const mine = this.#all.get(this.me); if (r.n < this.#highest || (mine && r.n === mine.n && r.sig === mine.sig) || r.n === Number.MAX_SAFE_INTEGER || !this.#true(r)) return;
    this.#highest = r.n; this.#all.delete(this.me); this.#said = -Infinity; this.#dirty = true;
  }
  /** One new word per computer a minute; the last of several counts. */
  #due(): Reach[] {
    const now = this.clock(), out: Reach[] = [];
    for (const [d, r] of this.#soon) {
      if (now - (this.#taken.get(d) ?? -Infinity) < REACH_PAUSE_MS) continue;
      this.#soon.delete(d); if (this.members.key(d) === null) continue;
      if (!this.#all.has(d) && this.#all.size >= REACH_MAX) continue;
      this.#all.set(d, r); this.#taken.set(d, now); this.#dirty = true; if (this.members.confirmed(d)) out.push(r);
    }
    return out;
  }
  /** Now and then: this computer's own word if its addresses changed, and words whose minute is over. To be sent to everybody. */
  beat(): Reach[] {
    this.#clean(); const out = this.#due(), now = this.clock(), mine = this.#all.get(this.me);
    if (this.members.key(this.me) !== null && this.#mine.length && (this.#anew || mine?.at.join() !== this.#mine.join()) && now - this.#said >= REACH_PAUSE_MS) {
      const r = { device: this.me, at: this.#mine, n: ++this.#highest }, whole = { ...r, sig: b64e(this.sign(reachData(this.team, r))) };
      this.#all.set(this.me, whole); this.#said = now; this.#anew = false; this.#dirty = true; out.push(whole);
    }
    return out;
  }
  /** Whoever is out is forgotten. */
  #clean(): void { for (const m of [this.#all, this.#soon, this.#taken, this.#was]) for (const d of m.keys()) if (this.members.key(d) === null) { m.delete(d); this.#dirty = true; } }
}
