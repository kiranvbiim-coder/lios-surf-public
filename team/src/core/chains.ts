// Every computer's changes in a scope are one row, each naming the one before (CONTRACT 4.1). Naming its last id names all of it.
import type { Change, Head, Rid, Upto } from "../contract.ts";
import type { Held } from "./records.ts";

export class Chains {
  readonly rows = new Map<string, Map<number, Held[]>>(); // "scope/device" -> dseq -> versions, normally one
  readonly #byId = new Map<Rid, Held>();
  readonly #named = new Map<Rid, { ids: Set<Rid>; lowest: number }>();
  /** Only changes whose signature checked. */
  constructor(changes: Iterable<Held>) {
    for (const h of changes) {
      const c = h.rec as Change, key = `${c.scope}/${c.device}`;
      let row = this.rows.get(key);
      if (!row) this.rows.set(key, row = new Map());
      const at = row.get(c.dseq);
      if (at) at.push(h); else row.set(c.dseq, [h]);
      this.#byId.set(h.id, h);
    }
  }
  /** Is this change in the row that `upto` names? "unknown": a change between them is not here yet. */
  covers(upto: Upto, h: Held, c: Change): "yes" | "no" | "unknown" {
    const scope = Object.hasOwn(upto, c.scope) ? upto[c.scope]! : undefined;
    const head = scope && Object.hasOwn(scope, c.device) ? scope[c.device]! : undefined;
    if (!head || c.dseq > head.dseq) return "no";
    if (c.dseq === head.dseq) return h.id === head.id ? "yes" : "no";
    const row = this.#from(head, c);
    return row.ids.has(h.id) ? "yes" : c.dseq >= row.lowest ? "no" : "unknown";
  }
  #from(head: Head, like: Change): { ids: Set<Rid>; lowest: number } {
    const known = this.#named.get(head.id);
    if (known) return known;
    const ids = new Set<Rid>();
    let id = head.id, dseq = head.dseq;
    for (;;) {
      const h = this.#byId.get(id), c = h?.rec as Change | undefined;
      if (!c) break;
      if (c.device !== like.device || c.scope !== like.scope || c.dseq !== dseq) { dseq = 0; break; } // names something that is not this row
      ids.add(id);
      id = c.dprev; dseq--;
      if (dseq === 0) break;
    }
    const row = { ids, lowest: dseq + 1 };
    this.#named.set(head.id, row);
    return row;
  }
  /** The first number this computer used twice in this scope, or Infinity. */
  fork(key: string): number {
    let first = Infinity;
    for (const [dseq, all] of this.rows.get(key) ?? []) if (all.length > 1 && dseq < first) first = dseq;
    return first;
  }
}
