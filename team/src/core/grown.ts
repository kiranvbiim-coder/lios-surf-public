/**
 * A map that many others go on from. Judging walks hundreds of lines of orders that share their beginning; with a copy of all that was before for each of them, four times
 * the terms cost sixteen times the work. `branch` gives one that begins with everything in here and goes its own way: neither sees what is set in the other later. Layers that nobody
 * changes any more are shared; each is more than twice as big as the next, so there are few to look through, and what is put together again and again stays little.
 * A value in here that is changed in place is changed through `own`, which first makes one that nobody else has.
 * The order is that of a Map: where a key was set first. Nothing is ever taken out.
 */
export class Grown<K, V> extends Map<K, V> {
  #own = new Map<K, V>(); #layers: Map<K, V>[] = []; #size = 0;
  branch(): Grown<K, V> {
    if (this.#own.size) {
      const all = [...this.#layers]; let top = this.#own;
      while (all.length && all.at(-1)!.size <= 2 * top.size) { const under = new Map(all.pop()!); for (const [k, v] of top) under.set(k, v); top = under; }
      all.push(top); this.#layers = all; this.#own = new Map();
    }
    const next = new Grown<K, V>(); next.#layers = this.#layers; next.#size = this.#size; return next;
  }
  /** The value for this key, to be changed: whatever was here when somebody branched off is left to them as it was. */
  own(k: K, copy: (v: V) => V): V | undefined { let v = this.#own.get(k); if (v === undefined && (v = this.get(k)) !== undefined) this.#own.set(k, v = copy(v)); return v; }
  override get(k: K): V | undefined { const v = this.#own.get(k); if (v !== undefined) return v; for (let i = this.#layers.length - 1; i >= 0; i--) { const w = this.#layers[i]!.get(k); if (w !== undefined) return w; } return undefined; }
  override has(k: K): boolean { return this.#own.has(k) || this.#layers.some((l) => l.has(k)); }
  override set(k: K, v: V): this { if (!this.has(k)) this.#size++; this.#own.set(k, v); return this; }
  override get size(): number { return this.#size; }
  override delete(): never { throw new Error("nothing is taken out of this"); }
  override clear(): never { throw new Error("nothing is taken out of this"); }
  override *entries(): MapIterator<[K, V]> {
    const all = [...this.#layers, this.#own];
    for (const [i, l] of all.entries()) for (const k of l.keys()) if (!all.some((x, j) => j < i && x.has(k))) yield [k, this.get(k)!];
  }
  override *keys(): MapIterator<K> { for (const [k] of this.entries()) yield k; }
  override *values(): MapIterator<V> { for (const [, v] of this.entries()) yield v; }
  override [Symbol.iterator](): MapIterator<[K, V]> { return this.entries(); }
  override forEach(f: (v: V, k: K, m: Map<K, V>) => void): void { for (const [k, v] of this.entries()) f(v, k, this); }
}
