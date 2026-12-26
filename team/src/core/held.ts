// The records on this computer's disk, and what follows from them. Nothing is in here before its commit returned (CONTRACT 8.1),
// so whatever is read from here may be sent and reported.
import type { Rid, TeamId } from "../contract.ts";
import { evaluate, type Evaluation } from "./evaluate.ts";
import type { Held } from "./records.ts";

export class RecordSet {
  readonly #byId = new Map<Rid, Held>();
  #seen: Evaluation | null = null;
  readonly controls: Held[] = [];
  readonly #came = new Map<Rid, number>();
  /** The how-manieth record of this computer it was: what was here before something else. It decides nothing that others have to see alike. */
  arrival = (id: Rid): number => this.#came.get(id) ?? Infinity;
  /** See World.pins: only asked for when a keeper has contradicted itself. */
  pins: () => Rid[] = () => [];
  /** See World.past. */
  past: () => { stood: Rid[]; declined: Rid[] } = () => ({ stood: [], declined: [] });
  constructor(readonly team: TeamId) {}
  get size(): number { return this.#byId.size; }
  has(id: Rid): boolean { return this.#byId.has(id); }
  get(id: Rid): Held | undefined { return this.#byId.get(id); }
  [Symbol.iterator](): IterableIterator<Held> { return this.#byId.values(); }
  /** `seen`: the evaluation of exactly this set with these added, if the caller has just made it. */
  add(list: Iterable<Held>, seen: Evaluation | null = null): Held[] {
    const fresh: Held[] = [];
    for (const h of list) if (!this.#byId.has(h.id)) {
      this.#came.set(h.id, this.#byId.size); this.#byId.set(h.id, h); fresh.push(h);
      if (h.rec.type !== "change" && h.rec.type !== "order") this.controls.push(h);
    }
    if (fresh.length) this.#seen = seen;
    return fresh;
  }
  /** What would be true with these as well. */
  tryWith(list: Held[]): Evaluation { return evaluate(this.team, [...this.#byId.values(), ...list], this.pins, this.past); }
  get now(): Evaluation { return (this.#seen ??= evaluate(this.team, this.#byId.values(), this.pins, this.past)); }
  /** The place this computer stands on is another one. */
  again(): void { this.#seen = null; }
}
