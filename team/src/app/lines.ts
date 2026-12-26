// Who is called, when, and which of two lines to the same computer stays. One attempt per computer at a time, with pauses that grow.
import type { Connection, DeviceId } from "../contract.ts";
import { deviceIdOf } from "../core/records.ts";

/** `lios1.<sign_pub>@<addresses>` says whose computer it is before anything is sent. The test link's addresses do not. */
export const deviceOfAddress = (a: string): DeviceId | null => { const m = /^lios1\.([A-Za-z0-9_-]{43})@/.exec(a); try { return m ? deviceIdOf(m[1]!) : null; } catch { return null; } };
export const addressesOf = (a: string): string[] => a.slice(a.indexOf("@") + 1).split(",").filter(Boolean);

interface Target { address: string; peer: DeviceId | null; /** the test link: its address names nobody, and whoever is there may come back with new keys */ unnamed?: boolean; tries: number; next: number; trying: boolean; /** answered at this address, or named by our own person: not held up by those that never did, and never left alone for long */ good: boolean; since: number }
export interface Calling { connect(address: string): Promise<Connection>; attach(c: Connection): void; /** a line to it stands */ has(peer: DeviceId): boolean; /** may be called: asked again before each attempt */ may(peer: DeviceId | null): boolean; /** is called whatever else is going on */ first(peer: DeviceId | null): boolean; clock?: () => number }
/** Attempts at once to computers that never answered, and lines a computer opens by itself. A big team does not need everybody on the line. */
const STRANGE_AT_ONCE = 24, LINES = 30;
/** An address where the named computer has never proved its key is left alone after this many attempts, until that computer says something new. */
const UNPROVED = 5;
export class Caller {
  readonly #all = new Map<string, Target>(); #timer: Timer | null = null; #stopped = false; #clock: () => number;
  constructor(private o: Calling) { this.#clock = o.clock ?? (() => performance.now()); }
  /** Call this computer whenever there is no line to it. A new address counts at once. */
  want(address: string, { fresh = false, good = false } = {}): void {
    const peer = deviceOfAddress(address), key = peer ?? address, t = this.#all.get(key);
    if (!t) this.#all.set(key, { address, peer, tries: 0, next: 0, trying: false, good, since: 0 });
    else if (t.address !== address || fresh) { if (t.address !== address) t.good = good; t.address = address; t.tries = 0; t.next = 0; } // proved at the old address says nothing about the new one
    if (t && good) t.good = true;
    this.look();
  }
  forget(peer: DeviceId): void { this.#all.delete(peer); }
  get addresses(): string[] { return [...this.#all.values()].filter((t) => t.good).map((t) => t.address); }
  /** The network came back, or the computer woke up: no pause counts any more. */
  now(): void { for (const t of this.#all.values()) { t.tries = 0; t.next = 0; } this.look(); }
  /** A line ended, or somebody new is known. */
  look(): void {
    if (this.#stopped) return; if (this.#timer) clearTimeout(this.#timer); this.#timer = null;
    const now = this.#clock(), all = [...this.#all.values()], lines = all.filter((t) => t.peer && this.o.has(t.peer)).length; let strange = all.filter((t) => t.trying && !t.good && !this.o.first(t.peer)).length, soon = Infinity;
    const free = all.filter((t) => !t.trying && !(t.peer && this.o.has(t.peer)) && (t.good || t.tries < UNPROVED || this.o.first(t.peer)) && this.o.may(t.unnamed ? null : t.peer)).sort((a, b) => a.tries - b.tries); // the main computer and those that answered before are not held up by `strange` below, so they need no place in the queue
    for (const t of free) {
      const special = this.o.first(t.peer);
      if (lines >= LINES && !special) continue;
      if (t.next > now) { soon = Math.min(soon, t.next); continue; }
      if (!special && !t.good && ++strange > STRANGE_AT_ONCE) continue; // its turn comes when one of the others has ended
      t.trying = true; void this.#try(t);
    }
    if (soon < Infinity) this.#timer = setTimeout(() => this.look(), Math.max(1, soon - now));
  }
  async #try(t: Target): Promise<void> {
    try {
      const c = await this.o.connect(t.address); t.trying = false;
      if (this.#stopped || (t.peer && !t.unnamed && c.remote !== t.peer)) { void c.close("stopping"); return; }
      if (t.peer === null || t.unnamed) { t.unnamed = true; t.peer = c.remote; }
      t.good = true; t.since = this.#clock();
      c.onClosed(() => { // a line that ends at once is as bad as none
        const short = this.#clock() - t.since < 5000; t.tries = short ? t.tries + 1 : 0; this.#later(t, short ? t.tries : 0);
      });
      this.o.attach(c); this.look();
    } catch { t.trying = false; t.tries++; this.#later(t, t.tries); }
  }
  #later(t: Target, tries: number): void { t.next = this.#clock() + (tries ? Math.min(t.good ? 5000 : 60_000, 125 * 2 ** Math.min(tries, 9)) : 250) * (0.5 + Math.random() / 2); this.look(); }
  stop(): void { this.#stopped = true; if (this.#timer) clearTimeout(this.#timer); }
}
