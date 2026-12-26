// Who numbers, and which orders are in force (CONTRACT 6). Everything is judged forward from the pin, the place this computer stands on: the
// line below it is fixed, and only a higher term that is right may leave it. What is off a line counts there as if it had no number.
import type { DeviceId, KeeperAssign, Order, RefusalCode, Rid, TermStart } from "../contract.ts";
import type { Held } from "./records.ts";
import { takeTurns, type Carried, type Folded, type Start, type Verdict } from "./fold.ts";
import type { Team } from "./state.ts";

const MAX_IDLE_TERMS = 20, MAX_TERM_STEP = 1000, MAX_CUTS_BACK = 100;
export interface World {
  genesis: Held; keeper: DeviceId;
  assigns: Held[]; starts: Held[]; orders: Held[];
  /** Records that give or end a right to name a keeper, wherever they stand. */
  rights: Held[];
  /** The owner's stops of a claim. */
  stops: Held[];
  /** Is this order or start really signed by the device it names? "unknown": that computer has not arrived. */
  signature: (h: Held, by: DeviceId) => "ok" | "bad" | "unknown";
  /** Is this assign really signed by the key it names? "unknown": that key has not arrived. */
  assignSigned: (h: Held) => "ok" | "bad" | "unknown";
  /** The state after a line, controls only. */
  walk: (line: Line, start?: Start) => Folded;
  get: (id: Rid) => Held | undefined;
  /** Places this computer has judged, or was told of when it was let in. The furthest on the line of the first is where it stands (4.3). */
  pins: () => Rid[];
  /** `stood`: ends of lines this computer left because a later term cut back. `declined`: where the sides begin that its person did not choose. */
  past: () => { stood: Rid[]; declined: Rid[] };
}
/** An order and all it goes on from, first to last, with what the walk along it has to know. */
export interface Line {
  /** The last order on it; "" or the team's id: the beginning. */
  id: Rid; length: number;
  /** All of it is put together only if somebody asks. */
  readonly path: Held[];
  /** The orders from this place in the path on. */
  since: (index: number) => Held[];
  /** The last term on it, where it is walked for a longer one: that steps over holes in private scopes (4.3). */
  last?: number;
  /** Changes of the owner that a cut left out and its start names: in force from that place in the path on (6.3). */
  carried: Carried[];
  /** Orders that are not on it. What had a number there still counts for a new owner (5.5), from this place in the path on. */
  off: Held[]; from: number;
  /** Stops of the owner without a number, when the question is what speaks against a change. */
  stops: Held[];
  /** Names the keeper of a term, as seen where the term begins. */
  naming: (team: Team, term: number, keeper: DeviceId) => void;
}
/** One of two histories that exclude each other. */
export interface Way { tip: Rid; term: number; keeper: DeviceId; /** its first order that the others do not have; "": it is where the others go on from */ first: Rid; /** a change of the owner on it that the others do not have */ change: Rid | null; mine: boolean }
/** No record can tell a liar who cut something away from a liar who added it later: only the person decides (6.3, "two sides"). */
export interface Sides { from: Rid; /** this computer stands where they part and waits for its person */ waits: boolean; ways: Way[] }
/** `first`: the first order beyond `stay` that has to be declined to stay; `rest`: the same for the other side. `without`: the other side is this same line up to `tip`, and declines `first`. */
interface Dispute { tip: Rid; stay: Rid; first: Rid | null; rest: Rid | null; flat: boolean; without?: true }
/** `len`: how many orders there are up to it. `jump`: one far below it, so that any place below is found in a few steps. */
interface Node { h: Held; n: number; end: number; term: number; keeper: DeviceId; len: number; up: Node; jump: Node }
/** Which record names a term, where several say the same: `of`. `turns`: the terms chosen for, as it went; `first`: for each, how many turns there were before it. Every judging of the whole has its own. */
interface Choices { of: Map<number, Rid>; turns: number[]; first: Map<number, number> }
/** `off`: terms on it that another record names now than when it was walked; `made`, `madeAt`: the choices it was walked with; `by`, `seen`: whose choices are counted in there, and how many of them. */
interface State extends Start { made: Choices; madeAt: number; by: Choices; seen: number; off: Set<number>; /** Something was chosen since for a term on it. */ moved: boolean; /** For lines that go on into a later term. It matters only after a hole in its own. */ later: boolean; hole: boolean }
export interface Terms {
  verdicts: Map<Rid, Verdict>;
  /** Orders in force, first to last. */
  path: Held[]; head: { term: number; n: number; id: Rid };
  term: number; keeper: DeviceId; started: boolean;
  /** The main computer, or whoever named it, has contradicted itself: nothing is numbered until the next term. */
  split: boolean;
  /** The right of whoever named the main computer has ended: what was numbered stays, and nothing more is, until the next term. `by`: the record that ended it. */
  stopped: { assign: Rid; by: Rid | null } | null;
  /** Another computer has begun the same term with a right of its own, so some stand there: the owner's computer names the next term by itself (6.3). */
  rival: boolean;
  /** Orders that were properly made but are not in force: their records keep their old sequence (6.2). */
  aside: Held[];
  /** The line in force, for the full walk. */
  line: Line;
  sides: Sides | null;
  /** How many orders were walked to find out: what an attacker can make bigger (test). */
  steps: number;
  /** The numbering is frozen: the last order before the contradiction, and where each of the histories after it ends. */
  fork: { from: Rid; tips: Rid[] } | null;
  /** The last term that a computer of `person` started. */
  startedBy: (person: (keeper: DeviceId) => boolean) => number;
  /** The orders up to this one, the first first; none if it does not go on from the others. */
  pathTo: (id: Rid) => Held[];
  /** The line of this order; "" and the team's id are the beginning. */
  lineTo: (id: Rid) => Line;
}

/** The team as seen by everyone who holds these records, numbered or not, for the one question of who may name a keeper. */
function withLoose(f: Folded, rights: Held[], keeper: DeviceId | null): Team {
  const team = f.team.clone(); team.keeper = keeper ?? "";
  const loose = rights.filter((h) => !f.positions.has(h.id));
  const isTurn = (h: Held) => h.rec.type === "owner_return" || h.rec.type === "rescue_replace";
  takeTurns(team, loose.filter(isTurn));
  // Two computers that retire each other are both out until a number says otherwise, so these are judged before any is applied.
  const retires = loose.filter((h) => h.rec.type === "device_retire"), good = retires.filter((h) => team.judge(h) === null);
  for (const h of good) team.apply(h);
  const takesAway = (h: Held) => h.rec.type === "member_remove" || h.rec.type === "member_leave" || (h.rec.type === "recovery_set" && h.rec.drop.length > 0);
  const rest = loose.filter((h) => !isTurn(h) && !retires.includes(h)).sort((a, b) => Number(takesAway(b)) - Number(takesAway(a)) || (a.id < b.id ? -1 : 1));
  const late = retires.filter((h) => !good.includes(h));
  for (let again = true; again;) {
    again = false;
    for (const h of rest) if (team.judge(h) === null) { team.apply(h); rest.splice(rest.indexOf(h), 1); again = true; break; }
    // A computer that came in only now, and retires the one before it.
    if (!again) for (const h of late.filter((x) => team.judge(x) === null)) { team.apply(h); late.splice(late.indexOf(h), 1); again = true; }
  }
  return team;
}

const MAX_WAYS = 4, MAX_DEEP = 3, MAX_ENDS = 8;
/** For tests: without it every line is walked by itself from the beginning, and the answer has to be the same. */
export const memory = { on: true };
const byId = (a: Held, b: Held): number => (a.id < b.id ? -1 : 1);
export function settleTerms(w: World): Terms {
  const root = w.genesis.id, rights = [...w.rights].sort(byId);
  const group = (list: Held[]) => { const m = new Map<number, Held[]>(); for (const h of [...list].sort(byId)) { const t = (h.rec as Order).term, l = m.get(t); if (l) l.push(h); else m.set(t, [h]); } return m; };
  const assigns = group(w.assigns), starts = group(w.starts);
  const keyOf = (h: Held): string => { const r = h.rec as KeeperAssign; return r.recovery ?? r.device; };

  const signed = (h: Held, by: DeviceId): boolean => w.signature(h, by) === "ok";
  const unsigned = (h: Held, by: DeviceId): Verdict => (w.signature(h, by) === "bad" ? { status: "refused", code: "BAD_SIGNATURE" } : { status: "waiting", code: "UNKNOWN_DEVICE" });
  // ---- what goes on from what: signatures and places only, no right is asked for ----
  const base = { h: w.genesis, n: 0, end: 0, term: 0, keeper: "", len: 0 } as unknown as Node; base.up = base.jump = base;
  const nodes = new Map<Rid, Node>(), next = new Map<Rid, Node[]>(), endOf = (id: Rid): { end: number; term: number } | undefined => (id === root ? { end: 0, term: 0 } : nodes.get(id));
  /** The starts of one keeper for a term, those that begin at this place. */
  const startsAt = new Map<string, Held[]>(), at = (term: number, keeper: DeviceId, cut: Rid) => `${term}/${keeper}/${cut}`;
  for (const [term, list] of starts) for (const h of list) { const r = h.rec as TermStart; if (term > 1 && signed(h, r.keeper)) { const k = at(term, r.keeper, r.cut.id), l = startsAt.get(k); if (l) l.push(h); else startsAt.set(k, [h]); } }
  for (const h of [...w.orders].sort((a, b) => { const x = a.rec as Order, y = b.rec as Order; return x.term - y.term || x.n - y.n || byId(a, b); })) {
    const o = h.rec as Order, p = endOf(o.prev), before = nodes.get(o.prev);
    if (!p || p.end + 1 !== o.n) continue;
    if (before?.term === o.term ? before.keeper !== o.keeper : o.term === 1 ? o.prev !== root || o.keeper !== w.keeper : p.term >= o.term || !startsAt.get(at(o.term, o.keeper, o.prev))?.some((s) => (s.rec as TermStart).cut.n === p.end)) continue;
    if (!signed(h, o.keeper)) continue;
    const up = before ?? base, node: Node = { h, n: o.n, end: o.n + o.items.length - 1, term: o.term, keeper: o.keeper, len: up.len + 1, up, jump: up.len - up.jump.len === up.jump.len - up.jump.jump.len ? up.jump.jump : up };
    nodes.set(h.id, node);
    const l = next.get(o.prev); if (l) l.push(node); else next.set(o.prev, [node]);
  }
  /** The order that many places up the line of this one. */
  const nodeAt = (n: Node, len: number): Node => { while (n.len > len) n = n.jump.len >= len ? n.jump : n.up; return n; };
  const nodeOf = (id: Rid): Node => nodes.get(id) ?? base;
  /** Is that order on the line to this one? */
  const isOn = (x: Rid, id: Rid): boolean => { const a = nodes.get(x), b = nodeOf(id); return !!a && b.len >= a.len && nodeAt(b, a.len) === a; };
  /** How many orders the lines to these two have in common. */
  const common = (x: Rid, y: Rid): number => { let a = nodeOf(x), b = nodeOf(y); a = nodeAt(a, b.len); b = nodeAt(b, a.len); while (a !== b) if (a.jump !== b.jump) { a = a.jump; b = b.jump; } else { a = a.up; b = b.up; } return a.len; };
  /** The first order on the line to `x` that is not on the one to `y`. */
  const parts = (x: Rid, y: Rid): Held | undefined => { const a = nodeOf(x), n = common(x, y); return n < a.len ? nodeAt(a, n + 1).h : undefined; };
  const kids = (id: Rid, term: number, keeper: DeviceId): Node[] => (next.get(id) ?? []).filter((k) => k.term === term && k.keeper === keeper);
  const paths = new Map<Rid, Held[]>();
  const pathTo = (id: Rid): Held[] => {
    let path = paths.get(id); if (path) return path;
    path = []; for (let n = nodes.get(id); n; n = nodes.get((n.h.rec as Order).prev)) { const have = paths.get(n.h.id); if (have) { path = [...have, ...path.reverse()]; paths.set(id, path); return path; } path.push(n.h); }
    paths.set(id, path.reverse()); return path;
  };
  /**
   * The changes of the owner that a term says its cut leaves out. It is no proof: each is judged on its own line, and one said by any of its starts counts.
   */
  const sayings = new Map<string, { n: number; id: Rid }[]>();
  const saying = (term: number, keeper: DeviceId, cut: Rid) => (sayings.size ? sayings.get(at(term, keeper, cut)) ?? [] : []);
  for (const [k, l] of startsAt) { const all = l.flatMap((s) => (s.rec as TermStart).changes ?? []).sort((a, b) => a.n - b.n || (a.id < b.id ? -1 : 1)); if (all.length) sayings.set(k, all); }

  const lineOf = (id: Rid, rest: Omit<Line, "id" | "length" | "path" | "since">): Line => {
    const end = nodeOf(id);
    return { id, length: end.len, get path() { return pathTo(id); }, since: (from) => { const out: Held[] = []; for (let n = end; n.len > from; n = n.up) out.push(n.h); return out.reverse(); }, ...rest };
  };
  const stoodOn = new Set<Rid>(), { stood, declined: no } = w.past();
  for (const id of stood) for (const h of pathTo(id)) stoodOn.add(h.id);
  /** Terms of one key that go back behind numbers cost a walk of their own: only its highest hundred are looked at. */
  const back = new Map<string, number[]>();
  for (const t of [...assigns.keys()].sort((a, b) => b - a)) for (const h of assigns.get(t)!) for (const s of starts.get(t) ?? []) { const r = s.rec as TermStart; if (r.keeper === (h.rec as KeeperAssign).keeper && (next.get(r.cut.id) ?? []).some((k) => k.term !== t)) { const l = back.get(keyOf(h)) ?? []; if (l.at(-1) !== t) l.push(t); back.set(keyOf(h), l); break; } }

  const waysOf = (tips: Rid[], own: Rid | null): Way[] => tips.map((tip) => {
    const path = pathTo(tip), rest = new Set(tips.filter((x) => x !== tip).flatMap((x) => pathTo(x).map((h) => h.id))), apart = path.filter((h) => !rest.has(h.id)), n = nodes.get(tip);
    const carried = apart.flatMap((h) => { const o = h.rec as Order; return saying(o.term, o.keeper, o.prev); }).flatMap((c) => { const x = nodes.get(c.id), i = x && (x.h.rec as Order).items[c.n - x.n]; return i ? [i] : []; });
    const change = [...apart.flatMap((h) => (h.rec as Order).items), ...carried].find((i) => w.get(i.id)?.rec.type === "owner_change")?.id ?? null;
    return { tip, term: n?.term ?? 1, keeper: n?.keeper ?? w.keeper, first: apart[0]?.id ?? "", change, mine: tip === own };
  });

  /** States at the places where terms begin, so that the way up to there is walked once, however many terms go on from it. */
  let steps = 0;
  const states = new Map<Rid, State[] | null>(), marks = new Set(w.starts.map((s) => (s.rec as TermStart).cut.id));
  /** A place judged before has to be looked at again only for the terms chosen for since. */
  const stateAt = (to: Node, most: number, naming: Line["naming"], chosen: Choices, last: number): State | undefined => {
    // Where nothing is chosen yet, it has to have been walked without a choice too: another judging may have chosen, and its state says so.
    const { turns } = chosen, differs = (x: State, t: number): boolean => { const a = x.folded.team.named.get(t), now = chosen.of.get(t); return !!a && (now === undefined ? (x.made.first.get(t) ?? Infinity) < x.madeAt : now !== a.id); };
    const fits = (x: State): boolean => {
      if (x.by !== chosen) { x.by = chosen; x.moved = true; x.off = new Set([...x.folded.team.named.keys()].filter((t) => differs(x, t))); }
      else for (const t of turns.slice(x.seen)) if (x.folded.team.named.has(t)) { x.moved = true; if (differs(x, t)) x.off.add(t); else x.off.delete(t); }
      x.seen = turns.length; return !x.off.size;
    };
    if (memory.on) for (let n = nodeAt(to, most); n.len > 0; n = n.up) {
      const { id } = n.h;
      if (!marks.has(id)) continue;
      const all = states.get(id); if (all === null) continue;
      // One that was judged with the same choices comes out the same again, also where they do not hold there.
      const later = last > n.term, usable = all?.filter((x) => !x.hole || x.later === later);
      let have = usable?.find(fits) ?? usable?.find((x) => !x.moved);
      if (!have) {
        const start = stateAt(n, n.len - 1, naming, chosen, last); steps += n.len - (start?.index ?? 0);
        const line = lineOf(id, { carried: [], off: [], from: Infinity, stops: [], naming, last: later ? Infinity : n.term }), folded = w.walk(line, start);
        if (!folded.whole) { states.set(id, null); continue; }
        have = { folded, index: n.len, made: chosen, madeAt: turns.length, by: chosen, seen: turns.length, off: new Set(start?.off), moved: false, later, hole: folded.gaps.holeIn === n.term };
        if (start) for (const h of line.since(start.index)) { const { term } = h.rec as Order; if (differs(have, term)) have.off.add(term); }
        else for (const t of folded.team.named.keys()) if (differs(have, t)) have.off.add(t); // nothing before it to go on from: all is looked at once
        if (all) all.push(have); else states.set(id, [have]);
      }
      if (have) return have;
    }
  };

  const asks = new Set([...nodes.values()].filter((n) => (n.h.rec as Order).items.some((i) => ["owner_claim", "claim_seen", "owner_change"].includes(w.get(i.id)?.rec.type ?? ""))).map((n) => n.h.id));

  /** All of it for a computer that stands on `pin`. `hold`: it goes no further from there. */
  const settle = (pin: Node | null, declined: ReadonlySet<Rid>, deep: number, hold = false): Terms => {
  const verdicts = new Map<Rid, Verdict>();
  // ---- a line and what is judged along it ----
  /** Which record named this keeper, as seen where the term begins; without one that counts there, the best that says so. */
  const chosen: Choices = { of: new Map(), turns: [], first: new Map() };
  const naming = (team: Team, term: number, keeper: DeviceId): void => {
    let best: { id: Rid; rank: number; key: string } | undefined, sure = false; const all: { id: Rid; rank: number }[] = [];
    for (const h of assigns.get(term) ?? []) {
      const r = h.rec as KeeperAssign;
      if (r.keeper !== keeper || w.assignSigned(h) !== "ok") continue;
      const said = team.assignRank(h.id, r), good = typeof said === "number", rank = good ? said : r.recovery === undefined ? 1 : team.ownKeys.has(r.recovery) ? 0 : 2;
      if (good) all.push({ id: h.id, rank });
      if (!best || (good && !sure) || (good === sure && (rank < best.rank || (rank === best.rank && chosen.of.get(term) === h.id)))) { best = { id: h.id, rank, key: keyOf(h) }; sure = good; }
    }
    if (best) team.named.set(term, { ...best, all: all.length ? all : [{ id: best.id, rank: best.rank }] });
  };
  const lines = new Map<string, Line>(), folds = new Map<Line, Folded>();
  /** Orders that this line does not have and that do not go on from it either: what is built on it speaks neither for nor against it. */
  const beside = (id: Rid, all: boolean): Held[] => {
    if (!all && !stoodOn.size && (!pin || isOn(pin.h.id, id))) return []; // everything it has judged is on it
    const list = all ? [...nodes.keys()].filter((x) => !isOn(x, id)) : [...new Set([...mine, ...stoodOn])].filter((x) => !isOn(x, id));
    if (!list.length) return [];
    const above = new Set<Rid>(), todo = [id];
    for (let x = todo.pop(); x !== undefined; x = todo.pop()) for (const k of next.get(x) ?? []) { above.add(k.h.id); todo.push(k.h.id); }
    return list.filter((x) => !above.has(x)).map((x) => nodes.get(x)!.h);
  };
  /** Up to its pin this computer has judged all itself: nothing that turns up beside its line speaks against that any more. */
  const judged = pin ? pathTo(pin.h.id) : [], mine = new Set(judged.map((h) => h.id));
  /**
   * `begun`: a term that begins at this place and has no order yet. `against`: what off the line counts against a change of the owner on it.
   * "every": the same also for what was judged long ago. "seen": only what this computer has judged itself, on its own line or where it stood before. "none": the line speaks for itself. "all": whatever is held.
   */
  const lineTo = (id: Rid, begun?: { term: number; keeper: DeviceId }, against: "none" | "seen" | "all" | "every" = "seen"): Line => {
    const key = `${id}/${begun?.term}/${begun?.keeper}/${against}`, have = lines.get(key);
    if (have) return have;
    const { len } = nodeOf(id), carried: Carried[] = [];
    let from = against === "every" || !pin ? 0 : common(id, pin.h.id);
    if (against === "none" || (from === len && against !== "every")) from = Infinity;
    const cross = (i: number, term: number, keeper: DeviceId, cut: Rid) => {
      for (const c of saying(term, keeper, cut)) { const n = nodes.get(c.id), change = n && !isOn(c.id, id) && n.term < term && !carried.some((x) => x.place.n === c.n && x.place.id === c.id) ? changeAt(c, i < from ? "none" : against) : null; if (change) carried.push({ ...change, at: i }); }
    };
    if (sayings.size) pathTo(id).forEach((h, i) => { const o = h.rec as Order, p = nodes.get(o.prev); if (o.term > 1 && p?.term !== o.term) cross(i, o.term, o.keeper, o.prev); });
    if (begun) cross(len, begun.term, begun.keeper, id);
    const off = from === Infinity ? [] : beside(id, against === "all" || against === "every"), stops = from !== Infinity && (against === "all" || against === "every") ? w.stops : [];
    // Lines that differ in nothing are one, and are walked once.
    const same = memory.on && !off.length && !stops.length && !carried.some((c) => c.at === len), plainKey = `${id}/${carried.map((c) => `${c.at}${c.change}`).join()}`, one = same ? lines.get(plainKey) : undefined;
    const line: Line = one ?? lineOf(id, { carried, off, stops, from: same ? Infinity : from, naming });
    if (same) lines.set(plainKey, line);
    lines.set(key, line);
    return line;
  };
  /** The lines that have been walked, by the last term on them: the terms are gone through from below, so no other can change. */
  const walked = new Map<number, Line[]>();
  const foldOf = (line: Line): Folded => { let f = folds.get(line); if (f) return f; const start = stateAt(nodeOf(line.id), Math.min(line.length, plain(line), ...line.carried.map((c) => c.at)), naming, chosen, nodeOf(line.id).term); steps += line.length - (start?.index ?? 0); folds.set(line, f = w.walk(line, start)); const t = nodes.get(line.id)?.term ?? 1, l = walked.get(t); if (l) l.push(line); else walked.set(t, [line]); return f; };
  /** Up to here what stands beside the line makes no difference: only claims, notices and changes ask for it. */
  const plain = (line: Line): number => { if (line.from === Infinity || (!line.off.length && !line.stops.length)) return Infinity; const i = line.path.findIndex((h, i) => i >= line.from && asks.has(h.id)); return i < 0 ? Infinity : i; };
  /** A change of the owner on the line of its own order: judged once, there. */
  const changeAt = (place: { n: number; id: Rid }, against: "none" | "seen" | "all" | "every"): Omit<Carried, "at"> | null => {
    const node = nodes.get(place.id)!, item = (node.h.rec as Order).items[place.n - node.n], h = item && w.get(item.id);
    if (h?.rec.type !== "owner_change") return null;
    const f = foldOf(lineTo(place.id, undefined, against));
    return f.verdicts.get(h.id)?.status === "accepted" ? { place, change: h.id, from: f.team, before: new Set([...f.positions].filter(([, n]) => n < place.n).map(([id]) => id)) } : null;
  };
  /** What gives a right and takes none. */
  const gifts = rights.filter(({ rec: r }) => r.type === "device_add" || r.type === "owner_return" || r.type === "rescue_replace" || (r.type === "recovery_set" && !r.drop.length));
  const known = new Set<DeviceId>(), looks = new Map<Line, Map<DeviceId | null, Team>>(), free = new Map<Folded, Map<DeviceId, number>>();
  let present = w.keeper;
  /** The highest term that each rescue key, and each computer, named somebody else for than this main computer; nobody's own word about themselves. */
  const byKeeper = new Map<DeviceId, [Map<string, Held>, Map<string, Held>]>(), assigned = new Map(w.assigns.map((h) => [h.id, h])), high = [...assigns.keys()].sort((x, y) => y - x);
  const isOthers = (h: Held, now: DeviceId): boolean => { const r = h.rec as KeeperAssign; return r.keeper !== now && (r.recovery !== undefined || r.device !== now); };
  const othersFor = (now: DeviceId): [Map<string, Held>, Map<string, Held>] => {
    let both = byKeeper.get(now); if (both) return both; byKeeper.set(now, both = [new Map(), new Map()]);
    for (const t of high) for (const h of assigns.get(t)!) { const tops = both[(h.rec as KeeperAssign).recovery === undefined ? 1 : 0]; if (!tops.has(keyOf(h)) && isOthers(h, now) && w.assignSigned(h) === "ok") tops.set(keyOf(h), h); }
    return both;
  };
  /**
   * Who may name a keeper for `term`, seen from the end of this line. The present keeper's computer can only be sent away when another
   * keeper is named (CONTRACT 5); whether one is must not hang on that very question, so for it any assign for a later term counts that
   * someone else signed with a right of their own by the numbers.
   */
  const seenFrom = (line: Line, term: number): Team => {
    const f = foldOf(line), now = present, { team } = f;
    let of = free.get(f); if (!of) free.set(f, of = new Map());
    let upTo = of.get(now);
    if (upTo === undefined) {
      upTo = 0;
      // Of one key's assigns the highest answers for all, unless its right has ended: then only those named there still count.
      const [byRecovery, byDevice] = othersFor(now);
      for (const [tops, ends, keys] of [[byRecovery, team.dropped, new Set([...team.ownKeys, ...team.trustedKeys])], [byDevice, team.ownerEnds, team.deviceOwner]] as const) for (const key of keys.keys()) {
        const top = tops.get(key); if (!top) continue;
        const stop = ends.get(key), ways = stop ? [...stop].map((id) => assigned.get(id)).filter((h): h is Held => !!h && isOthers(h, now) && w.assignSigned(h) === "ok") : [top];
        for (const h of ways) { const r = h.rec as KeeperAssign; if (r.term > upTo && typeof team.assignRank(h.id, r) === "number") upTo = r.term; }
      }
      of.set(now, upTo);
    }
    const keeper = upTo >= term ? null : now;
    let all = looks.get(line); if (!all) looks.set(line, all = new Map());
    let seen = all.get(keeper);
    if (!seen) {
      all.set(keeper, seen = withLoose(f, rights, keeper));
      for (const d of [...seen.deviceOwner.keys(), ...seen.lost.keys()]) known.add(d);
    }
    return seen;
  };

  /** Of several that say the same, this one still has its right: the lines are walked with it. */
  const choose = (term: number, id: Rid) => { if (chosen.of.get(term) !== id) { if (!chosen.first.has(term)) chosen.first.set(term, chosen.turns.length); chosen.turns.push(term); chosen.of.set(term, id); } for (const l of walked.get(term) ?? []) { const f = folds.get(l); if (f && f.team.named.get(term)?.id !== id) { folds.delete(l); looks.delete(l); free.delete(f); } } };

  // ---- where this computer stands ----
  const broken = new Set<number>(), begun: { term: number; keeper: DeviceId }[] = [];
  let fork: Terms["fork"] = null, stopped: Terms["stopped"] = null;
  const alone = (id: Rid, term: number, keeper: DeviceId, all = true): Rid => { for (let k = kids(id, term, keeper); k.length === 1 && (all || !declined.has(k[0]!.h.id)); k = kids(id, term, keeper)) id = k[0]!.h.id; return id; };
  const tipsOf = (id: Rid, term: number, keeper: DeviceId): Rid[] => { const to = alone(id, term, keeper), two = kids(to, term, keeper); return two.length > 1 ? two.flatMap((k) => tipsOf(k.h.id, term, keeper)) : [to]; };
  /** The orders of this term from here on, up to where the main computer contradicts itself. */
  const goOn = (id: Rid, term: number, keeper: DeviceId): Rid => {
    const to = alone(id, term, keeper, false), two = kids(to, term, keeper);
    if (two.length === 1) disputes.push({ tip: alone(to, term, keeper), stay: to, first: two[0]!.h.id, rest: null, flat: true }); // its person did not choose that one
    if (two.length > 1) { broken.add(term); fork = { from: to, tips: two.map((k) => alone(k.h.id, term, keeper)) }; }
    return to;
  };
  /** Which of its places on this line did a term's own keeper, or the key that named it, use in another way? */
  const contradicted = (tip: Node): { from: Rid; tips: Rid[] } | null => {
    const path = pathTo(tip.h.id), first = path.findIndex((h) => nodes.get(h.id)!.term === tip.term), { term, keeper } = tip, cut = (path[first]!.rec as Order).prev;
    for (const h of path.slice(first)) { const { prev } = h.rec as Order, k = kids(prev, term, keeper); if (k.length > 1) return { from: prev, tips: k.map((x) => alone(x.h.id, term, keeper)) }; }
    const others: { cut: Rid; keeper: DeviceId }[] = [];
    for (const s of starts.get(term) ?? []) { const r = s.rec as TermStart; if (r.keeper === keeper && r.cut.id !== cut && signed(s, keeper) && endOf(r.cut.id)?.end === r.cut.n && endOf(r.cut.id)!.term < term) others.push({ cut: r.cut.id, keeper }); }
    const named = foldOf(lineTo(tip.h.id)).team.named.get(term);
    if (named) for (const a of assigns.get(term) ?? []) { const r = a.rec as KeeperAssign; if (a.id !== named.id && r.keeper !== keeper && keyOf(a) === named.key && w.assignSigned(a) === "ok") for (const n of nodes.values()) if (n.term === term && n.keeper === r.keeper && nodes.get((n.h.rec as Order).prev)?.term !== term) others.push({ cut: (n.h.rec as Order).prev, keeper: r.keeper }); }
    if (!others.length) return null;
    const tips = [alone(cut, term, keeper), ...others.map((o) => alone(o.cut, term, o.keeper))].filter((x, i, l) => l.indexOf(x) === i), low = [cut, ...others.map((o) => o.cut)].sort((a, b) => endOf(a)!.end - endOf(b)!.end || (a < b ? -1 : 1))[0]!;
    return { from: low, tips };
  };
  // ---- where two sides part ----
  const disputes: Dispute[] = [], changesOn = (line: Line) => foldOf(line).team.changes;
  const lacks = <T extends { change: Rid }>(a: T[], b: { change: Rid }[]): T[] => a.filter((x) => !b.some((y) => y.change === x.change));
  /** Going on to `to`, a change of the owner is met: does anything speak against it that this computer has not judged itself? */
  const meets = (before: { change: Rid }[], to: Rid, begun?: { term: number; keeper: DeviceId }): void => {
    const own = lacks(changesOn(lineTo(to, begun, "none")), before);
    if (!own.length) return;
    const seen = lacks(changesOn(lineTo(to, begun)), before), all = lacks(changesOn(lineTo(to, begun, "all")), before), lost = lacks(own, all)[0];
    if (!lost) return;
    const order = nodes.get(lost.id)!.h, on = isOn(order.id, to);
    disputes.push({ tip: to, stay: on ? (order.rec as Order).prev : tip, first: order.id, rest: null, flat: lacks(own, seen).length > 0 });
  };
  /** Terms that are nothing for this computer, but may be another side. */
  const maybe: { h: Held; s: Held; to: Rid; first: Rid }[] = [];
  let onPin: { id: Rid; change: Rid }[] | null = null;
  const stoodChanges = () => (onPin ??= pin ? changesOn(lineTo(pin.h.id)) : []);
  /**
   * This start is right from where it begins itself, but not from the line in force. If a change of the owner makes the difference, or two of
   * the owner's computers that retire each other, both exclude each other.
   */
  const excludes = (h: Held, s: Held, to: Rid, first: Held | undefined, code: RefusalCode | undefined, before: Line): Dispute | null => {
    const r = h.rec as KeeperAssign, key = keyOf(h), t = r.term, cut = (s.rec as TermStart).cut.id, none = to === cut ? { term: t, keeper: r.keeper } : undefined;
    const from = lineTo(cut, { term: t, keeper: r.keeper }, "none");
    if (((s.rec as TermStart).changes ?? []).some((c) => !from.carried.some((x) => x.place.n === c.n && x.place.id === c.id))) return null;
    const here = changesOn(line), there = changesOn(lineTo(to, none, "none")), missing = lacks(here, there), fresh = lacks(there, here), was = foldOf(before).team;
    // The present owner's own start that leaves a change out without a word is not right, and nothing else.
    if (missing.length && code === undefined && was.changes.length && (r.recovery === undefined || was.ownKeys.has(r.recovery)) && !lacks(missing, was.changes).length) return null;
    const { positions, team: now } = foldOf(line), loose = (a: DeviceId, b: DeviceId) => rights.some((x) => x.rec.type === "device_retire" && x.rec.device === a && x.rec.old_device === b && !positions.has(x.id));
    const mutual = !missing.length && !fresh.length && code !== undefined && r.recovery === undefined && rights.some((x) => x.rec.type === "device_retire" && x.rec.old_device === key && !positions.has(x.id) && loose(key, x.rec.device) && now.isOwners(x.rec.device));
    if (!missing.length && (!first || (!fresh.length && !mutual))) return null;
    const team = withLoose(foldOf(from), gifts, null);
    if (typeof team.assignRank(h.id, r) !== "number" || !team.acts(r.keeper)) return null;
    return { tip: to, stay: tip, first: first?.id ?? null, rest: parts(line.id, to)?.id ?? null, flat: fresh.length > 0 && lacks(fresh, changesOn(lineTo(to, none))).length > 0 };
  };
  /** A change that stands here, and something beside the line, held by now, speaks against it: said, and nothing else. */
  const doubted = (): void => {
    const line = lineTo(pin!.h.id), has = changesOn(line); if (deep || hold || !has.length) return;
    const lost = lacks(has, changesOn(lineTo(pin!.h.id, undefined, "every")))[0]; if (!lost || !mine.has(lost.id)) return;
    disputes.push({ tip: (nodes.get(lost.id)!.h.rec as Order).prev, stay: pin!.h.id, first: lost.id, rest: null, flat: true, without: true });
  };
  let tip = root, term = 1, live = { term: 1, keeper: w.keeper }, line: Line;
  if (pin) {
    tip = pin.h.id; live = { term: pin.term, keeper: pin.keeper }; term = pin.term; present = pin.keeper;
    const two = contradicted(pin), named = pin.term > 1 ? foldOf(lineTo(tip)).team.named.get(pin.term) : undefined, a = named && w.get(named.id);
    if (hold) { /* it goes no further */ }
    else if (two) { broken.add(pin.term); fork = two; } // it stays where it is, takes nothing more of that term, and never goes back (4.3)
    else {
      const team = a && seenFrom(lineTo(tip), pin.term), key = named?.key;
      const still = team && assigns.get(pin.term)!.find((h) => { const r = h.rec as KeeperAssign; return r.keeper === pin!.keeper && w.assignSigned(h) === "ok" && typeof team.assignRank(h.id, r) === "number"; });
      if (still) choose(pin.term, still.id);
      // A change of the owner in this very term holds it: its right is not asked for again (6.3).
      if (a && !still && !foldOf(lineTo(tip)).team.changes.some((c) => nodes.get(c.id)?.term === pin!.term))
        stopped = { assign: a.id, by: rights.find((h) => { const r = h.rec; return (("drop" in r && r.drop?.some((d) => d.sign_pub === key)) || (r.type === "device_retire" && r.old_device === key) || (r.type === "member_remove" && team!.deviceOwner.get(key!) === r.person) || (r.type === "owner_return" && r.device !== key) || (r.type === "rescue_replace" && r.recovery === key)) && team!.judge(h) !== "NEEDS_RECORD"; })?.id ?? null };
      else { const to = goOn(tip, pin.term, pin.keeper), had = changesOn(lineTo(tip)); if (to !== tip) meets(had, to); tip = to; }
    }
    doubted();
    for (const h of pathTo(tip)) { const n = nodes.get(h.id)!; if (begun.at(-1)?.term !== n.term) begun.push({ term: n.term, keeper: n.keeper }); }
  } else { begun.push(live); if (!hold) tip = goOn(root, 1, w.keeper); }
  line = lineTo(tip);

  // ---- the terms above it, one after the other ----
  const keepers = new Map<number, DeviceId>(begun.map((b) => [b.term, b.keeper])), idle = new Map<string, number>();
  /** Two ways a term can be read, and no later term has said which: judged from the one a later cut lies on. */
  let open: { term: number; lines: Line[] } | null = null;
  const floor = term;
  for (const t of [...assigns.keys()].sort((a, b) => a - b)) {
    if (t <= floor || hold) continue;
    if (disputes.some((d) => !d.flat)) break; // the rest is judged for each side by itself
    const wasLine = line, codes = new Map<Held, RefusalCode>();
    const good: { h: Held; rank: number; from: Line; holds: boolean }[] = [], onOpen = (keeper: DeviceId): Line[] => { if (!open) return [line]; const l = (starts.get(t) ?? []).filter((s) => (s.rec as TermStart).keeper === keeper).flatMap((s) => open!.lines.filter((x) => { const { id } = (s.rec as TermStart).cut; return isOn(x.id, id) || (isOn(id, x.id) && nodes.get(id)!.term === open!.term); })); return l.length ? [...new Set(l)] : [line, ...open.lines]; };
    const cutsOf = (keeper: DeviceId) => (starts.get(t) ?? []).filter((s) => { const r = s.rec as TermStart, p = endOf(r.cut.id); return r.keeper === keeper && signed(s, keeper) && p && p.end === r.cut.n && p.term < t; });
    for (const h of assigns.get(t)!) {
      const r = h.rec as KeeperAssign, key = keyOf(h), sig = w.assignSigned(h);
      const said = ((idle.get(key) ?? 0) >= MAX_IDLE_TERMS || (back.get(key)?.indexOf(t) ?? 0) >= MAX_CUTS_BACK ? ["LIMIT" as const] : onOpen(r.keeper).map((from) => {
        const seen = seenFrom(from, t), rank = sig === "ok" ? seen.assignRank(h.id, r) : sig === "bad" ? "BAD_SIGNATURE" : r.recovery ? "NEEDS_RECORD" : "UNKNOWN_DEVICE";
        // A change of the owner numbered in this very term holds it: a better right for the same term comes too late, unless it has begun as well (6.3).
        if (typeof rank === "string") return rank;
        const holds = cutsOf(r.keeper).some((s) => lacks(changesOn(lineTo(alone((s.rec as TermStart).cut.id, t, r.keeper, false))), seen.changes).some((c) => nodes.get(c.id)!.term === t));
        if (t > live.term + MAX_TERM_STEP) return "LIMIT";
        if (!known.has(r.keeper) && !cutsOf(r.keeper).some((s) => { const { team } = foldOf(lineTo((s.rec as TermStart).cut.id)); return team.deviceOwner.has(r.keeper) && team.acts(r.keeper); })) return "UNKNOWN_DEVICE";
        return seen.acts(r.keeper) ? { rank, from, holds } : "ROLE_FORBIDDEN";
      })) as (RefusalCode | { rank: number; from: Line; holds: boolean })[], yes = said.find((x) => typeof x === "object");
      if (typeof yes === "object") good.push({ h, ...yes });
      else { const code = said[0] as RefusalCode; codes.set(h, code); verdicts.set(h.id, { status: code === "NEEDS_RECORD" || code === "UNKNOWN_DEVICE" ? "waiting" : "refused", code }); }
    }
    const begins = (h: Held) => cutsOf((h.rec as KeeperAssign).keeper).length > 0;
    // The better right wins; of one right the one that has begun; else the smaller id, which costs nothing while nobody has begun (6.3).
    good.sort((a, b) => Number(b.holds) - Number(a.holds) || a.rank - b.rank || Number(begins(b.h)) - Number(begins(a.h)) || byId(a.h, b.h));
    good.forEach(({ h }, i) => verdicts.set(h.id, i ? { status: "refused", code: "KEEPER_TIE_LOST" } : { status: "now" }));
    const best = good[0];
    begin: {
    if (!best) break begin;
    const { keeper } = best.h.rec as KeeperAssign, seen = seenFrom(best.from, t);
    keepers.set(t, keeper); present = keeper; term = t; choose(t, best.h.id);
    const ways: { s: Held; keeper: DeviceId }[] = [];
    const rivals = good.filter((g) => g !== best && g.rank === best.rank && keyOf(g.h) === keyOf(best.h) && (g.h.rec as KeeperAssign).keeper !== keeper && begins(g.h));
    for (const x of [best, ...rivals]) for (const s of cutsOf((x.h.rec as KeeperAssign).keeper)) {
      const r = s.rec as TermStart, cut = lineTo(r.cut.id, { term: t, keeper: r.keeper }), { changes } = foldOf(cut).team, wrong = (r.changes ?? []).filter((c) => !cut.carried.some((x) => x.place.n === c.n && x.place.id === c.id));
      // A name for a place nobody has: it is asked for. One that names no change makes the start wrong, and nothing else.
      if (wrong.length) { verdicts.set(s.id, wrong.some((c) => !w.get(c.id)) ? { status: "waiting", code: "BAD_CHAIN" } : { status: "refused", code: "BAD_CHAIN" }); continue; }
      // It goes on from what this computer's person has declined. A trusted key does not answer that question for them: it may be the very key that made the change (6.3).
      const back = [...declined].filter((d) => isOn(d, r.cut.id)).map((d) => nodes.get(d)!).sort((a, b) => a.len - b.len).map((n) => n.h), brings = (o: Held) => (o.rec as Order).items.some((i) => w.get(i.id)?.rec.type === "owner_change");
      if (cut.carried.some((c) => declined.has(c.place.id)) || back.some((o) => x.rank > 1 || brings(o))) { verdicts.set(s.id, { status: "refused", code: "STALE_TERM" }); if (!deep) maybe.push({ h: x.h, s, to: alone(r.cut.id, t, r.keeper), first: (back[0] ?? parts(r.cut.id, line.id) ?? s).id }); continue; }
      // A cut may leave out a change of the owner only if the present owner's own key named the keeper and the start says so: it stays in force (6.3).
      if (seen.changes.some((c) => !changes.some((d) => d.change === c.change)) || (best.rank > 1 && cut.carried.some((c) => c.at === cut.length))) verdicts.set(s.id, { status: "refused", code: "BAD_CHAIN" });
      else if (ways.some((y) => y.keeper === r.keeper && (y.s.rec as TermStart).cut.id === r.cut.id)) verdicts.set(s.id, { status: "refused", code: "KEEPER_TIE_LOST" }); // two with one cut say the same: the smaller id stands
      else ways.push({ s, keeper: r.keeper });
    }
    if (!ways.length) { for (const k of new Set(good.map((g) => keyOf(g.h)))) idle.set(k, (idle.get(k) ?? 0) + 1); break begin; }
    live = { term: t, keeper }; idle.clear(); begun.push(live); stopped = null; open = null; fork = null;
    if (ways.length > 1) {
      for (const { s } of ways) verdicts.set(s.id, { status: "refused", code: "KEEPER_SPLIT" });
      const cuts = ways.map(({ s }) => (s.rec as TermStart).cut).sort((a, b) => a.n - b.n || (a.id < b.id ? -1 : 1)), tips = ways.map(({ s, keeper: k }) => alone((s.rec as TermStart).cut.id, t, k));
      broken.add(t); fork = { from: cuts[0]!.id, tips: tips.filter((x, i) => tips.indexOf(x) === i).sort() };
      open = { term: t, lines: fork.tips.map((x) => lineTo(x)) };
      live = { term: begun.at(-2)?.term ?? 1, keeper: begun.at(-2)?.keeper ?? w.keeper }; begun.pop();
      break begin;
    }
    const cut = (ways[0]!.s.rec as TermStart).cut.id;
    verdicts.set(ways[0]!.s.id, { status: "now" });
    const to = goOn(cut, t, keeper);
    meets(changesOn(wasLine), to, to === cut ? { term: t, keeper } : undefined);
    tip = to; line = lineTo(tip, tip === cut ? { term: t, keeper } : undefined);
    if (fork) open = { term: t, lines: (fork as NonNullable<Terms["fork"]>).tips.map((x) => lineTo(x)) };
    }
    // Others that have begun this term: right from where they begin themselves, but not from here. If a change of the owner makes the difference, both exclude each other.
    for (const h of assigns.get(t)!) {
      const r = h.rec as KeeperAssign, code = codes.get(h);
      if (w.assignSigned(h) !== "ok" || code === "LIMIT") continue;
      // One that contradicts itself may carry the change on one of its ends: each end is looked at.
      for (const s of cutsOf(r.keeper)) if (verdicts.get(s.id)?.status !== "now") for (const to of tipsOf((s.rec as TermStart).cut.id, t, r.keeper).slice(0, MAX_ENDS)) {
        // Right from here too. If it contradicts itself, that freezes it, and the next term says which end counts (4.3): no question of two sides.
        const first = parts(to, line.id);
        // What this computer stands on, or its person has declined, answers without a walk. That there is another side is looked up at the end.
        const above = parts(to, pin?.h.id ?? root), named = new Set([...(sayings.size ? pathTo(to).flatMap((o) => { const x = o.rec as Order; return saying(x.term, x.keeper, x.prev); }) : []), ...((s.rec as TermStart).changes ?? [])].map((c) => c.id));
        const settled = (pin !== null && !!above && nodes.get(above.id)!.term <= pin.term) || [...declined].some((d) => isOn(d, to)) || stoodChanges().some((c) => !named.has(c.id) && !isOn(c.id, to));
        if (settled) { if (!deep && first) maybe.push({ h, s, to, first: first.id }); continue; }
        const d = excludes(h, s, to, first, code, wasLine);
        if (d) disputes.push(d);
        if (d && !d.flat) break;
      }
    }
  }
  // ---- two sides: each is judged for itself; if a later term is right on both, that has answered the question ----
  const open2 = disputes.find((d) => !d.flat);
  if (open2 && deep < MAX_DEEP) {
    const a = settle(nodes.get(open2.tip) ?? null, new Set([...declined, ...(open2.rest ? [open2.rest] : [])]), deep + 1), b = settle(nodes.get(open2.stay) ?? null, new Set([...declined, ...(open2.first ? [open2.first] : [])]), deep + 1);
    if (a.head.id === b.head.id) return a;
    let n = 0; while (n < a.path.length && a.path[n] === b.path[n]) n++;
    const at = n > judged.length ? a.path[n - 1]!.id : (pin?.h.id ?? (n ? a.path[n - 1]!.id : root)), still = settle(nodes.get(at) ?? null, declined, deep, true);
    const all = [a, b].flatMap((x) => (x.sides?.waits ? x.sides.ways.map((y) => y.tip) : [x.head.id])).filter((x, i, l) => l.indexOf(x) === i).slice(0, MAX_WAYS);
    // What is in force on one side only waits, and is not called history.
    const on = new Set(still.path.map((h) => h.id)), either = (id: Rid) => !on.has(id) && [a, b].some((x) => ["accepted", "now"].includes(x.verdicts.get(id)?.status ?? "") || (x.sides?.waits && x.verdicts.get(id)?.status === "waiting"));
    for (const [id, v] of still.verdicts) if (v.status !== "accepted" && v.status !== "now" && either(id)) still.verdicts.set(id, { status: "waiting", code: "TERM_UNKNOWN" });
    return { ...still, aside: still.aside.filter((h) => !either(h.id)), rival: false, split: false, stopped: null, started: true, fork: null, sides: { from: at, waits: true, ways: waysOf(all, null) } };
  }
  // Two main computers for one term: both have begun it, or the better one has not and cannot, since whoever began it with the other stays there.
  const two = keepers.has(term) ? term : live.term, rival = two > 1 && !broken.has(two) && (assigns.get(two) ?? []).some((h) => { const r = h.rec as KeeperAssign; return r.keeper !== keepers.get(two) && w.assignSigned(h) === "ok" && (starts.get(two) ?? []).some((s) => { const x = s.rec as TermStart, p = endOf(x.cut.id); return x.keeper === r.keeper && signed(s, r.keeper) && p?.end === x.cut.n && p.term < two; }) && typeof seenFrom(line, two).assignRank(h.id, r) === "number"; });

  // ---- what is said of each record ----
  const { path } = line, inForce = new Set(path.map((h) => h.id)), last = foldOf(line).team, named = last.named, onPath = new Map(path.map((h) => [(h.rec as Order).term, (h.rec as Order).keeper]));
  // A term that a later one goes on from is in force with it, whatever its own right was worth (6.3).
  for (const [t, a] of named) if (onPath.has(t)) { for (const h of assigns.get(t) ?? []) if (h.id !== a.id && verdicts.get(h.id)?.status === "now") verdicts.set(h.id, { status: "refused", code: "KEEPER_TIE_LOST" }); verdicts.set(a.id, { status: "now" }); keepers.set(t, onPath.get(t)!); }
  /** Had this key ever a right? What someone without one numbered is nothing (5.6). */
  const ever = (a: Held): boolean => { const r = a.rec as KeeperAssign; if (w.assignSigned(a) !== "ok") return false; if (last.gave(r)) return true; for (const l of looks.values()) for (const t of l.values()) if (t.gave(r)) return true; return false; };
  const everKeeper = new Map<string, boolean>(), wasNamed = (t: number, k: DeviceId): boolean => { const key = `${t}/${k}`; let is = everKeeper.get(key); if (is === undefined) everKeeper.set(key, is = t === 1 ? k === w.keeper : (assigns.get(t) ?? []).some((a) => (a.rec as KeeperAssign).keeper === k && ever(a))); return is; };
  for (const [t, list] of assigns) if (t <= floor) for (const h of list) {
    const r = h.rec as KeeperAssign, sig = w.assignSigned(h), rank = sig === "ok" ? last.assignRank(h.id, r) : sig === "bad" ? "BAD_SIGNATURE" : r.recovery ? "NEEDS_RECORD" : "UNKNOWN_DEVICE";
    verdicts.set(h.id, named.get(t)?.id === h.id && keepers.get(t) === r.keeper ? { status: "now" } : typeof rank === "string" ? { status: rank === "NEEDS_RECORD" || rank === "UNKNOWN_DEVICE" ? "waiting" : "refused", code: rank } : { status: "refused", code: keepers.has(t) ? "KEEPER_TIE_LOST" : "STALE_TERM" });
  }
  for (const h of w.assigns) if (!verdicts.has(h.id)) verdicts.set(h.id, { status: "waiting", code: "TERM_UNKNOWN" }); // above the place where two sides part
  /** Where the terms on the line begin. */
  const firsts = new Set(path.flatMap((h) => { const n = nodes.get(h.id)!; return n.up.term === n.term ? [] : [at(n.term, n.keeper, (h.rec as Order).prev)]; }));
  for (const h of w.starts) {
    const r = h.rec as TermStart, k = keepers.get(r.term), p = endOf(r.cut.id), used = firsts.has(at(r.term, r.keeper, r.cut.id));
    if (!used && verdicts.has(h.id)) continue;
    verdicts.set(h.id, !signed(h, r.keeper) ? unsigned(h, r.keeper) : used && startsAt.get(at(r.term, r.keeper, r.cut.id))![0] === h ? { status: "now" }
      : k === undefined && r.term > live.term ? { status: "waiting", code: "TERM_UNKNOWN" } : k === r.keeper && (!p || p.end !== r.cut.n || p.term >= r.term) ? { status: "waiting", code: "BAD_CHAIN" }
      : { status: "refused", code: k === r.keeper ? (used ? "KEEPER_TIE_LOST" : "KEEPER_SPLIT") : wasNamed(r.term, r.keeper) ? "STALE_TERM" : "NOT_KEEPER" });
  }
  const aside: Held[] = [];
  for (const h of w.orders) {
    const o = h.rec as Order, k = keepers.get(o.term), node = nodes.get(h.id);
    let v: Verdict;
    if (inForce.has(h.id)) v = { status: "accepted", n: o.n };
    else if (!wasNamed(o.term, o.keeper)) v = k === undefined && o.term > live.term ? { status: "waiting", code: "TERM_UNKNOWN" } : { status: "refused", code: "NOT_KEEPER" };
    else if (!signed(h, o.keeper)) v = unsigned(h, o.keeper);
    else {
      const twice = node && kids(o.prev, node.term, node.keeper).length > 1;
      if (node) v = { status: "refused", code: twice || (broken.has(o.term) && k === o.keeper && (fork as Terms["fork"])?.tips.includes(h.id)) ? "KEEPER_SPLIT" : "STALE_TERM" };
      else if (o.prev !== root && !w.get(o.prev)) v = { status: "waiting", code: "BAD_CHAIN" }; // a later term may go on from it: what lies between is asked for
      else if (k !== undefined && k !== o.keeper) v = { status: "refused", code: "STALE_TERM" };
      else v = { status: "waiting", code: o.term > 1 && !starts.get(o.term)?.length ? "TERM_UNKNOWN" : "BAD_CHAIN" };
      aside.push(h);
    }
    verdicts.set(h.id, v);
  }
  aside.sort((a, b) => (a.rec as Order).term - (b.rec as Order).term || (a.rec as Order).n - (b.rec as Order).n || byId(a, b));
  // What somebody who never had the right "numbered" had no number: it is left out of what a new owner has to wait for.
  line.off = line.off.filter((h) => { const o = h.rec as Order; return wasNamed(o.term, o.keeper); });
  // The question is answered already, but whoever stands on one side is told that there is another (6.3).
  let sides: Sides | null = null;
  if (!deep && !hold) for (let i = maybe.length - 1, tries = 0, had = new Set<Rid>(); i >= 0 && tries < 2 * MAX_WAYS && had.size < MAX_WAYS - 1; i--) {
    const x = maybe[i]!; if (had.has(x.first) || !last.gave(x.h.rec as KeeperAssign)) continue;
    tries++; const d = excludes(x.h, x.s, x.to, nodes.get(x.first)?.h, "STALE_TERM", line); if (d) { disputes.push({ ...d, flat: true }); had.add(x.first); }
  }
  // Changes of the owner that have a number elsewhere, also in lower terms than the one it stands in.
  const elsewhere = deep || hold ? [] : [...nodes.values()].filter((n) => !inForce.has(n.h.id) && (n.h.rec as Order).items.some((i) => w.get(i.id)?.rec.type === "owner_change" && !last.changes.some((c) => c.change === i.id)))
    .sort((a, b) => b.term - a.term || byId(a.h, b.h)).slice(0, MAX_WAYS).filter((n) => lacks(changesOn(lineTo(n.h.id, undefined, "none")), last.changes).some((c) => c.id === n.h.id));
  if (!deep && !hold && (disputes.length || elsewhere.length)) {
    const far = new Map<Rid, Rid>(), less = disputes.find((d) => d.without); // of the terms that go on from one place the last
    for (const d of disputes) if (!d.without && d.first !== null && (!far.has(d.first) || endOf(d.tip)!.end >= endOf(far.get(d.first)!)!.end)) far.set(d.first, d.tip);
    const tips = [...elsewhere.map((n) => n.h.id), ...far.values()].slice(0, MAX_WAYS - 1).map((x) => settle(nodes.get(x)!, new Set([...declined].filter((d) => !pathTo(x).some((h) => h.id === d))), deep + 1).head.id).filter((x, i, l) => !inForce.has(x) && l.indexOf(x) === i);
    if (less) { const x = settle(nodes.get(less.tip) ?? null, new Set([...declined, less.first!]), deep + 1).head.id; if (x !== tip && !tips.includes(x)) tips.push(x); }
    if (tips.length) { const all = [tip, ...tips], ps = all.map(pathTo); let n = 0; while (ps.every((q) => q[n] !== undefined && q[n] === ps[0]![n])) n++; sides = { from: n ? ps[0]![n - 1]!.id : root, waits: false, ways: waysOf(all, tip) }; }
  }
  const headTerm = path.length ? nodes.get(tip)!.term : 1;
  return {
    verdicts, path, line, head: { term: headTerm, n: endOf(tip)!.end, id: tip },
    term, keeper: keepers.get(term)!, started: live.term === term && !(broken.has(term) && begun.at(-1)!.term !== term), split: broken.has(term) || broken.has(live.term), stopped: live.term === term ? stopped : null,
    rival, sides, steps, aside, fork, pathTo, lineTo: (id) => lineTo(id === root ? "" : id), startedBy: (theirs) => Math.max(1, ...begun.filter((b) => theirs(b.keeper)).map((b) => b.term)),
  };  };
  // The furthest of the places on the line of the first one (4.3).
  let pin: Node | null = null;
  for (const id of w.pins()) { const n = nodes.get(id); if (n && (!pin || (n.end > pin.end && isOn(pin.h.id, id)))) pin = n; }
  const all = settle(pin, new Set(no), 0); all.steps = steps;
  return all;
}
