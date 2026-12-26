// Writing Yjs updates (format V1) from decoded parts: to cut one that is too large, and to give typing other client ids.
import * as Y from "yjs";

type Struct = Y.Item | Y.GC | Y.Skip;
type Dels = Map<number, { clock: number; len: number }[]>;

function encode(structs: Struct[], ds: Dels): Uint8Array {
  const e = new Y.UpdateEncoderV1(), number = (n: number) => e.writeClient(n), by = new Map<number, Struct[]>();
  for (const s of structs) { const l = by.get(s.id.client); if (l) l.push(s); else by.set(s.id.client, [s]); }
  const down = <T>(m: Map<number, T>) => [...m].sort(([a], [b]) => b - a);
  number(by.size);
  for (const [client, l] of down(by)) { number(l.length); number(client); number(l[0]!.id.clock); for (const s of l) s.write(e, 0); }
  number(ds.size);
  for (const [client, l] of down(ds)) { number(client); number(l.length); for (const d of l) { number(d.clock); number(d.len); } }
  return e.toUint8Array();
}
const NONE: Dels = new Map();
const sizeOf = (s: Struct) => encode([s], NONE).length;

/**
 * Cuts an own change into updates of at most `max` bytes that say the same when applied in this order. Only text can be cut
 * inside. A single value larger than `max` throws, or, with `lost`, is given to it and leaves its place empty: what stands around it goes on.
 */
export function split(update: Uint8Array, max: number, lost?: (value: unknown) => void): Uint8Array[] {
  if (update.length <= max) return [update];
  const { structs, ds } = Y.decodeUpdate(update), out: Uint8Array[] = [];
  let now: Struct[] = [], size = 8;
  const flush = () => { if (now.length) out.push(encode(now, NONE)); now = []; size = 8; };
  const queue = (structs as Struct[]).slice().reverse();
  for (let s = queue.pop(); s; s = queue.pop()) {
    const n = sizeOf(s);
    if (size + n > max) flush();
    if (8 + n <= max) { now.push(s); size += n; continue; }
    if (!(s instanceof Y.Item) || !(s.content instanceof Y.ContentString)) {
      if (!lost || !(s instanceof Y.Item)) throw new RangeError("one value is too large for a change");
      const c = s.content; lost(c instanceof Y.ContentFormat ? c.value : c instanceof Y.ContentType ? "" : c.getContent().at(-1));
      queue.push(new Y.Item(s.id, null, s.origin, null, s.rightOrigin, s.parent, s.parentSub, new Y.ContentDeleted(s.length))); continue;
    }
    let at = Math.floor(s.content.str.length / 2);
    const code = s.content.str.charCodeAt(at);
    if (code >= 0xdc00 && code <= 0xdfff) at++; // never inside one letter
    const rest = s.content.splice(at); // `s` keeps the first half
    s.length = at;
    queue.push(new Y.Item(Y.createID(s.id.client, s.id.clock + at), null, Y.createID(s.id.client, s.id.clock + at - 1), null, s.rightOrigin, s.parent, s.parentSub, rest), s);
  }
  const dels = encode([], ds.clients as Dels);
  if (ds.clients.size) {
    if (now.length && size + dels.length <= max) { out.push(encode(now, ds.clients as Dels)); now = []; }
    else { flush(); out.push(...cutDels(ds.clients as Dels, max)); }
  }
  flush();
  return out;
}

/**
 * What is left of this typing after a first part of it: the letters of `client` from `end` on, and what it takes away besides `ds`. Null: nothing. False:
 * `ds` takes away something this typing does not, so it is no part of it.
 */
export function after(update: Uint8Array, client: number, end: number, ds: { clients: ReadonlyMap<number, readonly { clock: number; len: number }[]> }): Uint8Array | null | false {
  const all = Y.decodeUpdate(update), { structs } = Y.decodeUpdate(Y.diffUpdate(update, Y.encodeStateVector(new Map([[client, end]])))), dels: Dels = new Map(all.ds.clients as Dels), has = Y.mergeDeleteSets([all.ds]).clients;
  for (const [c, l] of ds.clients) for (const d of l) if (!has.get(c)?.some((x) => x.clock <= d.clock && x.clock + x.len >= d.clock + d.len)) return false;
  for (const [c, l] of ds.clients) { let now = [...(has.get(c) ?? [])].map(({ clock, len }) => ({ clock, len })); for (const d of l) now = now.flatMap((x) => [{ clock: x.clock, len: Math.min(x.len, d.clock - x.clock) }, { clock: Math.max(x.clock, d.clock + d.len), len: x.clock + x.len - Math.max(x.clock, d.clock + d.len) }].filter((p) => p.len > 0)); if (now.length) dels.set(c, now); else dels.delete(c); }
  const left = (structs as Struct[]).filter((s) => !(s instanceof Y.Skip)); return left.length || dels.size ? encode(left, dels) : null;
}
function cutDels(ds: Dels, max: number): Uint8Array[] {
  const all = [...ds].flatMap(([client, l]) => l.map((d) => [client, d] as const)), out: Uint8Array[] = [], each = Math.max(1, Math.floor(max / 40)); // two numbers of at most 8 bytes, and the client
  for (let i = 0; i < all.length; i += each) { const now: Dels = new Map(); for (const [client, d] of all.slice(i, i + each)) { const l = now.get(client); if (l) l.push(d); else now.set(client, [d]); } out.push(encode([], now)); }
  return out;
}

/**
 * The same typing under client ids nobody else has. `free()` gives one id per piece of typing without a gap. What the updates say
 * about each other's letters follows; what they say about everyone else's stays.
 */
export function underOtherIds(updates: Uint8Array[], free: () => number): Uint8Array[] {
  const read = updates.map((u) => Y.decodeUpdate(u));
  const parts = read.flatMap((u) => (u.structs as Struct[]).filter((s) => !(s instanceof Y.Skip)).map((s) => ({ client: s.id.client, from: s.id.clock, to: s.id.clock + s.length, id: 0, base: 0 }))).sort((a, b) => a.client - b.client || a.from - b.from);
  parts.forEach((p, i) => { const q = parts[i - 1]; if (q && q.client === p.client && q.to >= p.from) { p.id = q.id; p.base = q.base; } else { p.id = free(); p.base = p.from; } });
  const of = (client: number, clock: number) => parts.find((p) => p.client === client && p.from <= clock && clock < p.to);
  const id = (x: Y.ID | null): Y.ID | null => { const p = x && of(x.client, x.clock); return p ? Y.createID(p.id, x.clock - p.base) : x; };
  return read.map(({ structs, ds }) => {
    const mine = (structs as Struct[]).filter((s) => !(s instanceof Y.Skip)).map((s) => (s instanceof Y.Item
      ? new Y.Item(id(s.id)!, null, id(s.origin), null, id(s.rightOrigin), s.parent instanceof Y.ID ? id(s.parent) : s.parent, s.parentSub, s.content)
      : new Y.GC(id(s.id)!, s.length)));
    const dels: Dels = new Map();
    const del = (client: number, clock: number) => { const l = dels.get(client), last = l?.[l.length - 1]; if (last && last.clock + last.len === clock) last.len++; else if (l) l.push({ clock, len: 1 }); else dels.set(client, [{ clock, len: 1 }]); };
    ds.clients.forEach((l, client) => { for (const d of l) for (let c = d.clock; c < d.clock + d.len; c++) { const x = id(Y.createID(client, c))!; del(x.client, x.clock); } });
    return encode(mine, dels);
  });
}
