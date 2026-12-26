// Who is here now, for people whose computers have no line to each other (CONTRACT 10, `here`): each computer tells its team mates which computers of the
// team it has a line to. A word for the screen only: it gives no right, is never "Saved with", never stored and never passed on. A liar can make somebody
// look present, no more.
import type { Connection, DeviceId } from "../contract.ts";
import { b32, fits, list } from "../core/fields.ts";

export interface HereMessage { t: "here"; list: DeviceId[] }
export const HERE_MAX = 300, HERE_PAUSE_MS = 2000;
export const isHere = (m: unknown): m is HereMessage => fits(m, { must: { t: (t) => t === "here", list: list(b32, 0, HERE_MAX) } });

export class Here {
  /** By line, so it is forgotten with the line. */
  readonly #said = new WeakMap<Connection, readonly DeviceId[]>(); readonly #told = new WeakMap<Connection, { text: string; at: number }>(); #now: ReadonlySet<DeviceId> = new Set(); #looked = -Infinity;
  constructor(private clock: () => number = () => performance.now()) {}
  get now(): ReadonlySet<DeviceId> { return this.#now; }
  /** True: worth a look at once. A flood of lists waits for the next beat, and the last one counts. */
  take(c: Connection, m: HereMessage): boolean { this.#said.set(c, m.list); return this.clock() - this.#looked > 500; }
  /** What to tell on this line, or null: nothing has changed since, or it is too soon. `mine`: the computers of the team I have a line to. */
  tell(c: Connection, mine: readonly DeviceId[]): HereMessage | null {
    const all = mine.filter((d) => d !== c.remote).sort().slice(0, HERE_MAX), text = all.join(), was = this.#told.get(c), now = this.clock();
    if ((was?.text ?? "") === text || (was && now - was.at < HERE_PAUSE_MS)) return null;
    this.#told.set(c, { text, at: now }); return { t: "here", list: all };
  }
  /** `lines`: those to computers of the team; `inTeam` is asked of everyone who is named. Returns null if nothing changed, else who is no longer named. */
  look(lines: readonly Connection[], inTeam: (d: DeviceId) => boolean): DeviceId[] | null {
    this.#looked = this.clock(); const next = new Set(lines.flatMap((c) => this.#said.get(c) ?? []).filter(inTeam)), gone = [...this.#now].filter((d) => !next.has(d));
    if (!gone.length && next.size === this.#now.size) return null;
    this.#now = next; return gone;
  }
}
