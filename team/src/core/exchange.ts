// What two computers tell and ask each other (CONTRACT 3.2, 10). Plain functions over the records held: the same question always gets
// the same answer, so loss, doubling and disorder on the way change nothing in the end.
import { MAX_FRAME_BYTES, REFUSAL_RULES, WANT_MAX_IDS, WANT_MAX_POSITIONS, WANT_MAX_SEQS, type AnyRecord, type Change, type DeviceId, type Head, type Heads, type Message, type Order, type PersonId, type RefusalCode, type Rid, type ScopeId } from "../contract.ts";
import { deviceIsHere, mayHold, mayReceive, type Evaluation } from "./evaluate.ts";
import type { RecordSet } from "./held.ts";
import { encode, read, type Held } from "./records.ts";

type Want = Extract<Message, { t: "want" }>;
const ASIDE = { count: 2000, bytes: 8 << 20 };
const RECORDS_BYTES = MAX_FRAME_BYTES / 2, ANSWER_BYTES = MAX_FRAME_BYTES;

/** The end of each computer's row as far as it is here without a hole and may be shown (what a removed person made after going is not). */
const rowEnds = new WeakMap<Evaluation, Map<PersonId, Map<string, Head>>>();
function ends(e: Evaluation, team: string, whose: PersonId = ""): Map<string, Head> {
  let by = rowEnds.get(e);
  if (!by) rowEnds.set(e, by = new Map());
  let all = by.get(whose);
  if (all) return all;
  by.set(whose, all = new Map());
  for (const [key, row] of e.chains.rows) {
    let head: Head | undefined;
    for (let dseq = 1, prev: Rid = team; ; dseq++) {
      const next = (row.get(dseq) ?? []).filter((h) => (h.rec as Change).dprev === prev).sort((a, b) => Number(e.positions.has(b.id)) - Number(e.positions.has(a.id)) || (a.id < b.id ? -1 : 1))[0];
      if (!next || hidden(e, next, whose)) break;
      head = { dseq, id: next.id }; prev = next.id;
    }
    if (head) all.set(key, head);
  }
  return all;
}
/**
 * Kept, but not passed on (CONTRACT 9). With a number everyone needs it to follow the order. The person who wrote it gets it: words that
 * an earlier computer of theirs had sent, and that do not count, can then be said again. Nobody else could tell them.
 */
const hidden = (e: Evaluation, h: Held, to: PersonId = ""): boolean => !e.positions.has(h.id) && !(to && h.rec.type === "change" && h.rec.author === to) && ["NOT_MEMBER", "BAD_SIGNATURE", "UNKNOWN_DEVICE"].includes(e.verdicts.get(h.id)?.code ?? "");

/**
 * May that computer have this record? Where there is another side (6.3), what counts only there is kept for this person's choice, and goes only
 * to those who are in there, by that side's own records; what counts here only to those who are in here.
 */
const gives = (e: Evaluation, h: Held, to: DeviceId): boolean => {
  if (!e.terms.sides || e.terms.sides.waits) return mayReceive(e, to, h.scope);
  const good = (v: Evaluation) => ["accepted", "now"].includes(v.verdicts.get(h.id)?.status ?? ""), there = e.others().filter(good);
  return ((good(e) || !there.length) && mayReceive(e, to, h.scope)) || there.some((v) => mayReceive(v, to, h.scope));
};
/** Whoever was taken out of a conversation or a document is told so, and nothing after it: else their screen goes on as if they were in. */
export const tellsOut = (e: Evaluation, h: Held, to: DeviceId): boolean => h.rec.type === "scope_remove" && isTheirs(e, h.rec.person, to) && ["accepted", "now"].includes(e.verdicts.get(h.id)?.status ?? "");
const isTheirs = (e: Evaluation, p: PersonId, d: DeviceId): boolean => deviceIsHere(e, d) && e.now.deviceOwner.get(d) === p;
const personAt = (e: Evaluation, d: DeviceId): PersonId => (deviceIsHere(e, d) ? e.now.deviceOwner.get(d)! : "");
/** What this computer has on its disk, as far as that peer may know. `guest`: the owner on a new computer, before the return is written (5.4). */
export function headsFor(set: RecordSet, peer: DeviceId, guest = false): Heads {
  const e = set.now, seqs: Heads["seqs"] = {}, may = new Map<ScopeId, boolean>();
  const allowed = (s: ScopeId) => { let m = may.get(s); if (m === undefined) may.set(s, m = guest ? s === "team" : mayReceive(e, peer, s)); return m; };
  for (const s of e.now.scopes.keys()) if (allowed(s)) seqs[s] = {};
  for (const [key, head] of ends(e, set.team, personAt(e, peer))) {
    const cut = key.indexOf("/"), scope = key.slice(0, cut);
    if (allowed(scope)) (seqs[scope] ??= {})[key.slice(cut + 1)] = head;
  }
  const loose = set.controls.filter((h) => h.rec.type !== "team_genesis" && ((!guest && !allowed(h.scope) && tellsOut(e, h, peer)) || (!e.positions.has(h.id) && (guest ? allowed(h.scope) : gives(e, h, peer)) && !hidden(e, h)))).map((h) => h.id);
  return { orders: allowed("team") ? { ...e.terms.head } : { term: 0, n: 0, id: set.team }, seqs, loose };
}

/** What to ask a peer for, given what it says it has. null: nothing. `asked` keeps a lost record from being asked for in a circle. */
export function wantsFrom(set: RecordSet, me: DeviceId, theirs: Heads, asked: Set<string>, aside: ReadonlyMap<Rid, Held> = new Map()): Want | null {
  const e = set.now, ids = new Set<Rid>(), positions: [number, number][] = [], seqs: NonNullable<Want["seqs"]> = [];
  const once = (key: string) => !asked.has(key) && !!asked.add(key);
  const id = (x: Rid) => { if (x !== set.team && !set.has(x) && ids.size < WANT_MAX_IDS && once(x)) ids.add(x); };
  const range = (from: number, to: number) => { if (from <= to && positions.length < WANT_MAX_POSITIONS && once(`n${from}-${to}`)) positions.push([from, to]); };
  for (const x of theirs.loose) id(x);
  if (theirs.orders.n > 0 && !set.has(theirs.orders.id)) { range(e.terms.head.n + 1, theirs.orders.n); id(theirs.orders.id); }
  // Orders that hang in the air: ask for what lies between, or for the one they name.
  for (const [rid, v] of e.terms.verdicts) if (v.status === "waiting" && v.code === "BAD_CHAIN") {
    const r = set.get(rid)!.rec;
    if (r.type === "order") { range(e.terms.head.n + 1, r.n - 1); id(r.prev); } else if (r.type === "term_start") id(r.cut.id);
  }
  // An order nobody here can judge yet, for example after the owner came back on a computer not heard of: what it numbers says who that is.
  for (const h of aside.values()) if (h.rec.type === "order") { id(h.rec.prev); for (const i of h.rec.items) if (!aside.has(i.id)) id(i.id); }
  for (const [rid, v] of e.terms.verdicts) if (v.status === "waiting") { const r = set.get(rid)!.rec; if (r.type === "order") for (const i of r.items) if (i.scope === "team") id(i.id); }
  for (const m of e.missing) if (Object.hasOwn(theirs.seqs, m.scope) && (m.scope === "team" || mayHold(e, me, m.scope) || !e.now.scopes.has(m.scope) || e.now.scopes.get(m.scope)!.left.has(e.now.deviceOwner.get(me)!) /* taken out, and offered it again: somebody has added this person once more */)) id(m.id);
  const mine = ends(e, set.team, personAt(e, me));
  for (const [scope, row] of Object.entries(theirs.seqs)) for (const [device, head] of Object.entries(row)) {
    const have = mine.get(`${scope}/${device}`)?.dseq ?? 0;
    if (head.dseq > have) { if (!set.has(head.id) && seqs.length < WANT_MAX_SEQS && once(`${scope}/${device}/${have + 1}-${head.dseq}`)) seqs.push({ scope, device, from: have + 1, to: head.dseq }); }
    else id(head.id); // the same number with another content: one of the two is a second use
  }
  for (const row of e.chains.rows.values()) for (const all of row.values()) for (const h of all) { const v = e.verdicts.get(h.id)!; if (v.code === "SEQ_GAP" || v.code === "EQUIVOCATION") id((h.rec as Change).dprev); }
  if (!ids.size && !positions.length && !seqs.length) return null;
  return { t: "want", ...(positions.length ? { positions } : {}), ...(seqs.length ? { seqs } : {}), ...(ids.size ? { ids: [...ids] } : {}) };
}

/** Ranges put together, so that asking for the same thing a thousand times costs once. */
function merged(all: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [from, to] of all.filter(([a, b]) => a <= b).sort((a, b) => a[0] - b[0])) { const last = out.at(-1); if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to); else out.push([from, to]); }
  return out;
}
/** What is held between those numbers: walks through what is here, however much was asked for. `at`: held things in rising order. */
function* between<T>(held: readonly T[], at: (x: T) => number, ranges: [number, number][]): Iterable<T> {
  for (const [from, to] of merged(ranges)) {
    let lo = 0, hi = held.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (at(held[mid]!) < from) lo = mid + 1; else hi = mid; }
    for (; lo < held.length && at(held[lo]!) <= to; lo++) yield held[lo]!;
  }
}
/** The records a peer asked for and may have, control records first, in messages that fit a frame; at most 4 MiB, then it has to ask again. */
export function answer(set: RecordSet, peer: DeviceId, want: Want, guest = false): Message[] {
  const e = set.now, out = new Set<Held>(), add = (h: Held | undefined) => { if (h && (guest ? h.scope === "team" : gives(e, h, peer) || tellsOut(e, h, peer)) && !hidden(e, h, whose)) out.add(h); }, whose = personAt(e, peer);
  for (const x of want.ids ?? []) add(set.get(x));
  const lastOf = (h: Held) => { const o = h.rec as Order; return o.n + o.items.length - 1; }, path = e.terms.path;
  for (const h of between(path, lastOf, want.positions ?? [])) add(h);
  for (const [, to] of merged(want.positions ?? [])) add(path[path.findIndex((h) => lastOf(h) >= to)]); // the one the range ends in
  // Without these an order of a later term says nothing to whoever gets it.
  if ([...out].some((h) => h.rec.type === "order" && h.rec.term > 1)) for (const h of set.controls) if ((h.rec.type === "keeper_assign" || h.rec.type === "term_start") && ["now", "accepted"].includes(e.verdicts.get(h.id)!.status)) add(h);
  const asked = new Map<string, [number, number][]>();
  for (const w of want.seqs ?? []) { const key = `${w.scope}/${w.device}`, l = asked.get(key); if (l) l.push([w.from, w.to]); else asked.set(key, [[w.from, w.to]]); }
  for (const [key, ranges] of asked) { const row = e.chains.rows.get(key); if (row) for (const [, all] of between([...row].sort((a, b) => a[0] - b[0]), ([d]) => d, ranges)) for (const h of all) add(h); }
  const rank = (h: Held) => (h.rec.type === "team_genesis" ? 0 : h.rec.type === "order" ? 2 : h.rec.type === "change" ? 3 : 1);
  const messages: Message[] = [];
  let list: AnyRecord[] = [], bytes = 0, all = 0;
  for (const h of [...out].sort((a, b) => rank(a) - rank(b))) {
    if ((all += h.size + 1) > ANSWER_BYTES && all > h.size + 1) break;
    if (bytes + h.size > RECORDS_BYTES && list.length) { messages.push({ t: "records", list }); list = []; bytes = 0; }
    list.push(h.rec); bytes += h.size + 1;
  }
  if (list.length || !messages.length) messages.push({ t: "records", list }); // an empty one says: that is all I may give
  return messages;
}

/**
 * What a computer that is out is told once more: the records that put it out, and if it cannot know their signer yet, what the team had
 * numbered up to the moment the signer got that right. Nothing that came after (CONTRACT 10).
 */
export function farewell(set: RecordSet, peer: DeviceId, theirs: Heads): AnyRecord[] {
  const e = set.now, t = e.now, person = t.deviceOwner.get(peer), good = (h: Held) => ["accepted", "now"].includes(e.verdicts.get(h.id)!.status), n = (h: Held) => e.positions.get(h.id) ?? Infinity;
  if (person === undefined) return [];
  const line = [peer]; // who added it, and who added that one
  for (let d = t.addedBy.get(peer); d !== undefined && !line.includes(d) && t.deviceOwner.get(d) === person; d = t.addedBy.get(d)) line.push(d);
  const out = set.controls.filter((h) => {
    const r = h.rec;
    if (!good(h)) return false;
    if (r.type === "member_remove") return r.person === person || line.some((d) => t.letIn.get(d)?.has(r.person));
    if (r.type === "member_leave") return t.deviceOwner.get(r.device) === person;
    if (r.type === "device_retire") return line.includes(r.old_device);
    return r.type === "owner_return" && r.person === person && r.device !== peer;
  });
  if (!out.length) return [];
  const signers = new Set(out.map((h) => (h.rec as { device: DeviceId }).device)), people = new Set([...signers].map((d) => t.deviceOwner.get(d)));
  const gave = (h: Held) => { const r = h.rec; return good(h) && ((r.type === "member_add" && people.has(r.person)) || (r.type === "device_add" && signers.has(r.new_device.device)) || (r.type === "role_set" && people.has(r.person)) || (r.type === "keeper_assign" && set.controls.some((x) => x !== h && x.rec.type === "keeper_assign" && x.rec.keeper === peer))); };
  const last = Math.min(...out.map(n)), upTo = Math.max(0, ...set.controls.filter(gave).map(n).filter((x) => x < last)), known = theirs.orders.n;
  const before: AnyRecord[] = [];
  if (upTo > known) for (const h of e.terms.path) { const o = h.rec as Order; if (o.n > upTo) break; if (o.n + o.items.length - 1 <= known) continue; before.push(o); for (const [i, x] of o.items.entries()) { const y = o.n + i < last && x.scope === "team" ? set.get(x.id) : undefined; if (y) before.push(y.rec); } }
  // The owner may have come back since on a computer this one has never heard of (5.4). Without that it would not believe the owner's word.
  const turns = people.has(t.owner) ? set.controls.filter((h) => good(h) && (h.rec.type === "owner_return" || h.rec.type === "rescue_replace") && !out.includes(h)) : [];
  return [...before, ...turns.map((h) => h.rec), ...out.map((h) => h.rec)];
}

export interface Taken { fresh: Held[]; seen: Evaluation | null; refused: { code: RefusalCode; id?: Rid; detail?: string }[]; strikes: number }
/**
 * Records from another computer: read strictly, judged together with what is here. What may not stay is dropped, everything else
 * is for the caller to save. `aside`: records whose signer is not known yet; they stay in memory only, since nothing about them is checked.
 */
export function takeIn(set: RecordSet, me: DeviceId, list: unknown[], aside: Map<Rid, Held>): Taken {
  const refused: Taken["refused"] = [], known = new Map<Rid, Held>(aside);
  let strikes = 0;
  const no = (code: RefusalCode, id?: Rid, detail?: string) => { refused.push({ code, id, detail }); if (REFUSAL_RULES[code].strike) strikes++; };
  for (const raw of list) {
    let r;
    try { r = read(encode(raw as AnyRecord), set.team); } catch { no("MALFORMED"); continue; }
    if ("refused" in r) no(r.refused, r.id, r.detail);
    else if (!set.has(r.ok.id)) known.set(r.ok.id, r.ok);
  }
  aside.clear();
  if (!known.size) return { fresh: [], seen: null, refused, strikes };
  for (;;) {
    const fresh = [...known.values()], seen = fresh.length ? set.tryWith(fresh) : set.now;
    const drop = fresh.filter((h) => {
      const code = seen.verdicts.get(h.id)?.code;
      if (code && seen.others().some((v) => { const x = v.verdicts.get(h.id); return x && (!x.code || (x.code !== "UNKNOWN_DEVICE" && REFUSAL_RULES[x.code].outcome !== "drop")); }) && (h.scope === "team" || seen.others().some((v) => mayHold(v, me, h.scope)))) return false; // good on another side, and the person may choose that one
      if (code === "UNKNOWN_DEVICE") { aside.set(h.id, h); return true; }
      if (code && REFUSAL_RULES[code].outcome === "drop") { no(code, h.id); return true; }
      if (h.scope !== "team" && deviceIsHere(seen, me) && !mayHold(seen, me, h.scope) && (h.rec as Change).device !== me && !tellsOut(seen, h, me)) { no("NOT_FOR_YOU", h.id); return true; }
      return false;
    });
    for (const h of drop) known.delete(h.id);
    if (!drop.length) {
      let bytes = 0, n = 0;
      for (const [id, h] of [...aside].reverse()) if (++n > ASIDE.count || (bytes += h.size) > ASIDE.bytes) aside.delete(id); // the newest stay
      for (const h of fresh) { const v = seen.verdicts.get(h.id)!; if (v.status === "refused" && v.code) refused.push({ code: v.code, id: h.id }); }
      return { fresh, seen: fresh.length ? seen : null, refused, strikes };
    }
  }
}
