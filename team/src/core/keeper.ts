// The keeper's side: which records get the next numbers, and where a new term starts (CONTRACT 4.3, 6.2).
import { ORDER_BATCH_ITEMS, REFUSAL_RULES, type Change, type ControlRecord, type DeviceId, type Order, type PersonId, type Rid } from "../contract.ts";
import type { RecordSet } from "./held.ts";
import { sign, type Held, type Identity } from "./records.ts";
import { covered, place } from "./state.ts";

/** Is this computer the one that numbers now, and does it have everything it needs for that? */
export const mayNumber = (set: RecordSet, me: DeviceId): boolean => {
  const { terms, judgedTo } = set.now;
  return terms.keeper === me && terms.started && !terms.split && !terms.stopped && !terms.sides?.waits && judgedTo === terms.head.n;
};

/**
 * The next records to number. Order: what the owner's own key did; then what had a number before, in its old sequence; then what takes
 * something away; then the other control records; then changes. A record that needs another one waits. What is refused for good gets a
 * number too, so that it cannot come to life later; only what a removed person made stays without one.
 */
/** `gaps`: on a damaged disk, what an order that can't be read any more had numbered goes back to its place. */
export function nextItems(set: RecordSet, max = ORDER_BATCH_ITEMS, gaps = false): Held[] {
  const e = set.now, sim = e.ordered.clone(), out: Held[] = [], taken = new Set<Rid>(), late: Held[] = [];
  sim.keeper = e.terms.keeper; sim.term = e.terms.term;
  const open = (h: Held | undefined): h is Held => !!h && !e.positions.has(h.id) && !taken.has(h.id) && h.rec.type !== "order" && h.rec.type !== "team_genesis" && e.verdicts.get(h.id)?.code !== "BAD_SIGNATURE";
  const take = (h: Held) => { out.push(h); taken.add(h.id); };
  const stuck = new Set(e.missing.filter((m) => !m.passed).map((m) => m.scope)), held = new Set<string>(); // rows that wait
  const number = (h: Held): boolean => {
    if (out.length >= max || !open(h) || stuck.has(h.scope)) return false;
    const v = e.verdicts.get(h.id)!, r = h.rec as ControlRecord | Change;
    if (r.type === "keeper_assign" || r.type === "term_start") { if (v.status === "waiting") return false; take(h); return true; }
    if (r.type !== "change") {
      const code = sim.judge(h);
      if (code === null) { sim.apply(h); take(h); return true; }
      if (code !== "checking" && code !== "NOT_MEMBER" && REFUSAL_RULES[code].outcome !== "hold" && !late.includes(h)) late.push(h);
      return false;
    }
    const row = place(r.scope, r.device);
    if (held.has(row) || v.code === "EQUIVOCATION" || v.code === "UNKNOWN_DEVICE" || sim.row(h, r) !== null) return false;
    const { code, claims } = sim.access(r, h, e.chains), final = code !== null && code !== "checking" ? code : covered(claims, h, r, e.chains) ?? code;
    if (final === "checking" || final === "NOT_MEMBER" || (final !== null && REFUSAL_RULES[final].outcome === "hold")) { held.add(row); return false; }
    sim.heads.set(row, { dseq: r.dseq, id: h.id });
    take(h);
    return true;
  };

  const controls = set.controls.filter(open), turns = controls.filter((h) => h.rec.type === "owner_return" || h.rec.type === "rescue_replace");
  for (const h of turns.filter((x) => e.verdicts.get(x.id)!.status === "now").sort((a, b) => (a.rec as { turn: number }).turn - (b.rec as { turn: number }).turn)) number(h);
  // Where the order before one can't be read any more: who had a number there is named by no order of these terms. Its place is before the next one if it was here
  // before that came, and if its maker did not know that one or a later one yet. Else a removal would be judged by the rights of a later day, and somebody taken out
  // could be in again. Several of one gap: whoever knew less of the numbers comes first.
  const orders = gaps ? [...set].filter((h) => h.rec.type === "order").map((h) => ({ id: h.id, o: h.rec as Order })) : [], placeOf = new Map(orders.map(({ id, o }) => [id, [o.term, o.n] as const]));
  const later = (a: readonly [number, number], b: readonly [number, number]) => a[0] - b[0] || a[1] - b[1];
  for (const h of e.terms.aside) {
    const o = h.rec as Order;
    if (gaps && !set.has(o.prev)) {
      const named = new Set(orders.flatMap((x) => (x.o.term <= o.term ? x.o.items.map((i) => i.id) : []))), at = set.arrival(h.id), end: readonly [number, number] = [Infinity, 0], knew = (x: Held) => placeOf.get((x.rec as ControlRecord).last) ?? ((x.rec as ControlRecord).last === set.team ? ([0, 0] as const) : end);
      const here = controls.filter((x) => !named.has(x.id) && set.arrival(x.id) < at && (knew(x) === end || later(knew(x), [o.term, o.n]) < 0));
      for (const x of here.sort((a, b) => later(knew(a), knew(b)) || set.arrival(a.id) - set.arrival(b.id))) number(x);
    }
    for (const i of o.items) { const x = set.get(i.id); if (x) number(x); }
  }
  const tight = controls.filter((h) => sim.tightens(h.rec)), rest = controls.filter((h) => !tight.includes(h));
  for (let again = true; again && out.length < max;) {
    again = false;
    for (const h of [...tight, ...rest]) again = number(h) || again;
  }
  if (out.length < max) {
    // As they came in, but each computer's own in its order: one that came early waits for the ones before it.
    const arrived = new Map<Rid, number>(), changes: { h: Held; at: number; dseq: number }[] = [];
    for (const h of set) arrived.set(h.id, arrived.size);
    for (const [key, row] of e.chains.rows) for (let d = (sim.heads.get(key)?.dseq ?? 0) + 1, at = 0; row.has(d); d++) for (const h of row.get(d)!) { at = Math.max(at, arrived.get(h.id)!); changes.push({ h, at, dseq: d }); }
    for (const c of changes.sort((x, y) => x.at - y.at || x.dseq - y.dseq)) number(c.h);
    for (const h of late) if (out.length < max && open(h)) take(h);
  }
  return out;
}
/** Any number of records, in as many orders as they need, one after the other. */
export function makeOrders(set: RecordSet, me: Identity, items: Held[]): Held[] {
  const { head, term } = set.now.terms, out: Held[] = []; let { n, id } = head;
  for (let i = 0; i < items.length; i += ORDER_BATCH_ITEMS) {
    const part = items.slice(i, i + ORDER_BATCH_ITEMS), h = sign({ v: 1, type: "order", team: set.team, keeper: me.id, term, n: n + 1, items: part.map((x) => ({ id: x.id, scope: x.scope })), prev: id }, me); out.push(h); n += part.length; ({ id } = h);
  }
  return out;
}
export function makeOrder(set: RecordSet, me: Identity, items: Held[]): Held {
  const { head, term } = set.now.terms;
  return sign({ v: 1, type: "order", team: set.team, keeper: me.id, term, n: head.n + 1, items: items.map((h) => ({ id: h.id, scope: h.scope })), prev: head.id }, me);
}

/** One of the histories a main computer made when it contradicted itself, for the screen: who was there, and how far it goes. */
export interface History { tip: Rid; n: number; people: Voice[]; mine: boolean }
/** Someone who went on from this history, and who let them into the team. `byOwner`: the owner did, or they are the owner. */
export interface Voice { person: PersonId; letInBy?: PersonId; byOwner: boolean }
/**
 * When the numbering is frozen: the histories, the one to propose first. That is the one more people name in what they signed, of those who
 * were in the team before the contradiction: first those the owner let in himself, since anyone else could have invented people (4.3). Only what
 * everyone may hold counts, so everyone sees the same people.
 */
export function histories(set: RecordSet): History[] {
  const { terms } = set.now, { fork } = terms;
  if (!fork) return [];
  const before = set.now.at(fork.from).team, on = new Map<Rid, number>(), here = new Set(terms.path.map((h) => h.id)), stop = new Set([set.team, ...terms.pathTo(fork.from).map((h) => h.id)]);
  fork.tips.forEach((tip, i) => { for (const h of terms.pathTo(tip)) if (!stop.has(h.id)) on.set(h.id, i); });
  const climb = (id: Rid): number | undefined => { // later terms go on from one of them
    const way: Rid[] = [];
    let at: Rid | undefined = id;
    while (at !== undefined && !stop.has(at) && !on.has(at)) { const h: Held | undefined = set.get(at); way.push(at); stop.add(at); at = h?.rec.type === "order" ? h.rec.prev : undefined; }
    const i = at === undefined ? undefined : on.get(at);
    if (i !== undefined) for (const x of way) { on.set(x, i); stop.delete(x); }
    return i;
  };
  const named = new Map<PersonId, Set<number>>();
  for (const h of set) {
    const r = h.rec;
    if (h.scope !== "team" || r.type === "team_genesis" || r.type === "order" || !before.deviceHere(r.device) || h.signedBy?.ok === false) continue;
    const i = climb(r.last), p = before.deviceOwner.get(r.device)!;
    if (i !== undefined) named.set(p, (named.get(p) ?? new Set()).add(i));
  }
  const letIn = new Map<PersonId, PersonId>();
  for (const h of set.controls) if (h.rec.type === "member_add" && before.people.has(h.rec.person) && before.deviceOwner.has(h.rec.device) && set.now.verdicts.get(h.id)?.status === "accepted") letIn.set(h.rec.person, before.deviceOwner.get(h.rec.device)!);
  const voice = (person: PersonId): Voice => { const by = letIn.get(person); return { person, ...(by ? { letInBy: by } : {}), byOwner: person === before.owner || by === before.owner }; };
  const own = before.deviceOwner.get(terms.pathTo(fork.tips[0]!).filter((h) => !stop.has(h.id)).map((h) => (h.rec as Order).keeper)[0] ?? "");
  const count = (x: History, byOwner: boolean) => x.people.filter((p) => p.person !== own && named.get(p.person)!.size === 1 && (p.byOwner || !byOwner)).length;
  return fork.tips.map((tip, i) => ({ tip, n: (terms.pathTo(tip).at(-1)?.rec as Order | undefined)?.items.length ? endOf(terms.pathTo(tip).at(-1)!) : 0, people: [...named].filter(([, s]) => s.has(i)).map(([p]) => voice(p)), mine: here.has(tip) || terms.path.some((h) => on.get(h.id) === i) }))
    .sort((a, b) => count(b, true) - count(a, true) || count(b, false) - count(a, false) || Number(b.mine) - Number(a.mine) || b.n - a.n || (a.tip < b.tip ? -1 : 1));
}
const endOf = (h: Held): number => (h.rec as Order).n + (h.rec as Order).items.length - 1;

/**
 * The first record of a new keeper: up to where the older orders stay. Default: as far as every record of the team is here.
 * `before`: an order to undo with everything after it (what a stolen computer did, CONTRACT 5.4). `on`: of two histories, the one to go
 * on with; left out, the first of `histories`.
 */
export function makeStart(set: RecordSet, me: Identity, before?: Rid, on = histories(set)[0]?.tip): Held | null {
  const e = set.now, { terms } = e;
  if (terms.keeper !== me.id || terms.started || terms.sides?.waits) return null;
  const kept = new Set<Rid>();
  let cut = { n: 0, id: set.team };
  for (const h of on === undefined ? terms.path : terms.pathTo(on)) {
    // Before a hole that everybody would stop at, and before a number under a wrong scope: others could never follow (4.3).
    if (h.id === before || (h.rec as Order).items.some((i) => (set.has(i.id) ? set.get(i.id)!.scope !== i.scope : i.scope === "team"))) break;
    cut = { n: endOf(h), id: h.id }; kept.add(h.id);
  }
  // A change of the owner stays in force also when the cut lies before it, if the start says where it stands (6.3).
  const changes = e.ordered.changes.filter((c) => !kept.has(c.id)).map(({ n, id }) => ({ n, id }));
  return sign({ v: 1, type: "term_start", team: set.team, device: me.id, last: terms.head.id, term: terms.term, keeper: me.id, cut, ...(changes.length ? { changes } : {}) }, me);
}
