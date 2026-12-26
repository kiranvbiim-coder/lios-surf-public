// What the choice between two sides shows (CONTRACT 6.3): only what a liar cannot make. For the screen; it decides nothing.
import { tag } from "../codec.ts";
import type { DeviceId, Order, OwnerChange, PersonId, Rid } from "../contract.ts";
import type { RecordSet } from "./held.ts";
import { sha256, type Held } from "./records.ts";
import type { Way } from "./terms.ts";

export interface Side extends Way {
  /** The owner on this side. */
  owner: PersonId;
  /** People this computer knew before the sides parted, of whom a computer known and confirmed then has signed here since. */
  known: PersonId[];
  /** People who came after, and who let them in: a liar can make as many as he likes. */
  fresh: { person: PersonId; by: PersonId }[];
  /** If the owner changed here: who confirmed that they had seen the notice. */
  confirmed: PersonId[];
  /** Three numbers made from the end of this side: two people who read them to each other stand on the same one. */
  numbers: string;
}
export interface Choice {
  from: Rid; waits: boolean; sides: Side[];
  /** There is something to choose: this computer waits, or somebody it knew before, other than whoever began the terms there, has signed on another side. */
  open: boolean;
  /** What speaks against a change on one of the sides, and who signed it: stops of its claim, and what has a number only beside it. */
  against: { record: Rid; by: PersonId }[];
  /** Whom to call first: people known before who are in on every side and began none of the terms. */
  call: PersonId[];
}

export function choice(set: RecordSet): Choice | null {
  const e = set.now, { sides, pathTo } = e.terms;
  if (!sides) return null;
  const before = e.at(sides.from).team, others = e.others(), began = new Set<PersonId>();
  const known = (d: DeviceId): PersonId | undefined => { const p = before.deviceOwner.get(d); return p !== undefined && before.deviceHere(d) && before.confirmed(d, "team") ? p : undefined; };
  let at = 0;
  // Where people stood when they signed something since: each record names the last place its writer knew. It may lie on none of the ways, for
  // example at the end of the old owner's line; then it speaks for the sides without the change that is not on it.
  const stood = new Map<Rid, Set<PersonId>>(), common = new Set(pathTo(sides.from).map((h) => h.id));
  const ran = new Set<PersonId>(), mine = new Set(pathTo(sides.ways.find((x) => x.mine)?.tip ?? sides.from).map((h) => h.id)); // whoever numbers on another side proves nothing by being there
  for (const h of set) {
    const r = h.rec, order = r.type === "order" ? h.id : r.type === "team_genesis" ? undefined : r.last, p = known(r.type === "order" ? r.keeper : r.type === "team_genesis" ? "" : r.device);
    if (order === undefined || p === undefined || common.has(order) || set.get(order)?.rec.type !== "order" || ["BAD_SIGNATURE", "UNKNOWN_DEVICE"].includes(e.verdicts.get(h.id)?.code ?? "")) continue;
    if (r.type === "order" && !mine.has(h.id)) ran.add(p);
    let l = stood.get(order); if (!l) stood.set(order, l = new Set()); l.add(p);
  }
  const on = sides.ways.map((x) => new Set(pathTo(x.tip).map((h) => h.id))), changes = sides.ways.map((x) => x.change);
  const speaksFor = (i: number): PersonId[] => [...new Set([...stood].flatMap(([order, who]) => {
    if (on[i]!.has(order)) return [...who];
    if (changes[i] !== null || on.some((x) => x.has(order))) return [];
    const there = pathTo(order); return there.length && !there.some((h) => (h.rec as Order).items.some((x) => changes.includes(x.id))) ? [...who] : [];
  }))];
  const list = sides.ways.map((way, index): Side => {
    const there = way.mine ? e : others[at++]!, path = pathTo(way.tip), rest = way.first ? path.slice(path.findIndex((h) => h.id === way.first)) : [], fresh = new Map<PersonId, PersonId>(), change = way.change ? (set.get(way.change)!.rec as OwnerChange) : null;
    for (const o of rest) {
      const { keeper, term, items } = o.rec as Order, first = known(keeper);
      if (term > e.at(sides.from).team.term && first !== undefined) began.add(first);
      for (const i of items) {
        const r = set.get(i.id)?.rec;
        if (!r || !("device" in r) || !there.positions.has(i.id)) continue;
        if (r.type === "member_add" && !before.people.has(r.person)) fresh.set(r.person, there.ordered.deviceOwner.get(r.device) ?? r.device);
      }
    }
    const b = sha256(tag("side"), new TextEncoder().encode(way.tip));
    return { ...way, owner: there.ordered.owner, known: speaksFor(index), fresh: [...fresh].map(([person, by]) => ({ person, by })), confirmed: change ? [...new Set(set.controls.flatMap(({ id, rec: r }) => (r.type === "claim_seen" && r.claim === change.claim && there.positions.has(id) ? [known(r.device) ?? ""] : [])))].filter(Boolean) : [],
      numbers: [0, 2, 4].map((i) => 1000 + (((b[i]! << 8) | b[i + 1]!) % 9000)).join(" ") };
  });
  const elsewhere = list.filter((s) => !s.mine).some((s) => s.known.some((p) => !began.has(p) && !ran.has(p)));
  const all = [...(sides.waits ? others : [e, ...others])];
  const claims = new Set(list.flatMap((s) => (s.change ? [(set.get(s.change)!.rec as OwnerChange).claim] : []))), changed = list.map((s, i) => [s, s.mine ? e : others[list.slice(0, i).filter((x) => !x.mine).length]!] as const).filter(([s]) => s.change).map(([, v]) => v);
  const ends = (h: Held) => { const r = h.rec; return (r.type === "owner_stop" && claims.has(r.claim)) || r.type === "owner_return" || r.type === "rescue_replace" || r.type === "device_retire" || r.type === "member_remove" || (r.type === "recovery_set" && r.drop.length > 0); };
  const against = changed.length ? set.controls.filter((h) => ends(h) && changed.every((v) => !v.positions.has(h.id))).map((h) => ({ record: h.id, by: before.deviceOwner.get((h.rec as { device: DeviceId }).device) ?? "" })).filter((x) => x.by) : [];
  return { from: sides.from, waits: sides.waits, sides: list, open: sides.waits || elsewhere, against, call: [...before.people.keys()].filter((p) => !began.has(p) && all.every((v) => v.ordered.people.has(p))) };
}
