// Walks numbered records in their order (CONTRACT 3.3, 5). Used for the final answer and, controls only, for "what was true at that point".
import { REFUSAL_RULES, type Change, type Order, type RefusalCode, type Rid, type ScopeId } from "../contract.ts";
import type { Held } from "./records.ts";
import type { Line } from "./terms.ts";
import type { Chains } from "./chains.ts";
import { Grown } from "./grown.ts";
import { BY_HAND, covered, place, Team, type Claims } from "./state.ts";

/**
 * accepted: numbered, and it stands. now: works without a number. waiting: nothing wrong, not yet of effect (or `code` says what is missing).
 * checking: it depends on something still to come; keep showing it if it was shown. refused: never applied; the record is kept.
 * The number is apart from the verdict on purpose.
 */
export interface Verdict { status: "accepted" | "now" | "waiting" | "checking" | "refused"; code?: RefusalCode; n?: number }
export interface Folded {
  team: Team; verdicts: Grown<Rid, Verdict>; positions: Grown<Rid, number>;
  /** Numbered records that are not here. Those of a scope one is not in are no gap (3.3). */
  /** Numbered records that are not here. `passed`: nothing waits for it any more (4.3). */
  missing: { id: Rid; scope: ScopeId; n: number; passed?: true }[];
  /** Changes a computer wrote before anyone had confirmed it for the team, as it was at their own place (5). They may only add. */
  unproven: Set<Rid>;
  /** Last position the team's records were judged at. */
  judgedTo: number;
  /** The last term that the owner's own rescue key named. */
  above: number;
  /** No word of the owner in it hangs on what later records add. */
  whole: boolean;
  /** What is still open, to go on from. */
  gaps: Gaps;
}
interface Parked { h: Held; c: Change; n: number }
/**
 * What a gap leaves behind while nobody closes it. It is carried from one place to the next like all the rest; else one record that never comes would have everything after it
 * walked again for every term. `next`: by the number it is before; null: it came. `others`: the last one first. `parked`: false when it has been judged. `holeIn`: the last term with a hole in a private scope: only a later one steps over it.
 */
interface Gaps { missing: Grown<number, Folded["missing"][number]>; next: Grown<string, Parked | null>; others: { x: Parked; before: Gaps["others"] } | null; parked: Grown<Rid, boolean>; broken: Grown<ScopeId, true>; stopped: boolean; holeIn: number }
/** What the walk needs to know of a record's signature. */
export type Known = (h: Held) => "ok" | "bad" | "unknown";

/** A change of the owner that a cut left out: `from` is the team right after it, `before` what had a number until then (6.3). `at`: the place in the path it counts from. */
export interface Carried { at: number; place: { n: number; id: Rid }; change: Rid; from: Team; before: ReadonlySet<Rid> }
export interface FoldWith {
  voices?: Team["voices"];
  /** Removals that count although their signer is out by now, and ones that do not count (5.1, "both stay"). */
  kept?: ReadonlySet<Rid>; undone?: ReadonlySet<Rid>;
}
/** The state after the first `index` orders of a line, to go on from. Only controls. */
export interface Start { folded: Folded; index: number }
/** `full`: changes too, for the final answer. */
export function fold(genesis: Held, line: Line, get: (id: Rid) => Held | undefined, known: Known, chains: Chains, full: boolean, { voices, kept = new Set(), undone = new Set() }: FoldWith, start?: Start): Folded {
  const team = start ? start.folded.team.branch() : new Team(genesis), verdicts = start?.folded.verdicts.branch() ?? new Grown<Rid, Verdict>(), positions = start?.folded.positions.branch() ?? new Grown<Rid, number>();
  // Of a line that goes on from a place judged before only the rest is looked at, and the order before it.
  const begin = Math.max(0, (start?.index ?? 0) - 1), rest = line.since(begin), orderAt = (at: number): Held => rest[at - begin]!, lastTerm = line.last ?? (rest.at(-1)?.rec as Order | undefined)?.term ?? 1;
  const was = start?.folded.gaps, missing: Gaps["missing"] = was?.missing.branch() ?? new Grown(), broken: Gaps["broken"] = was?.broken.branch() ?? new Grown(), unproven = new Set<Rid>();
  const open: { h: Held; c: Change; n: number; claims: Claims; again: boolean }[] = [];
  let stopped = was?.stopped ?? false, judgedTo = (start?.folded.judgedTo ?? 0) + (stopped ? 1 : 0), holeIn = was?.holeIn ?? 0;
  if (voices) team.voices = voices;
  /** What speaks against a change of the owner: what had a number beside this line, and stops. A cut by the owner's own rescue key takes it away for good (5.5). */
  const beside = (above: number) => { team.hidden.clear(); for (const h of line.stops) if (!positions.has(h.id) && known(h) === "ok") team.hidden.set(h.id, h); for (const o of line.off) if ((o.rec as Order).term >= above) for (const i of (o.rec as Order).items) { const h = get(i.id); if (h && !positions.has(h.id) && known(h) === "ok") team.hidden.set(h.id, h); } };
  /**
   * Changes numbered before what they need (CONTRACT 4.3): the one before them in their row, or their document. They keep the number and
   * are judged the moment that is numbered, so an unfair order costs nobody a word. Everyone who holds a change sees this alike from the
   * order alone; those outside a private scope need not know of it.
   */
  const next: Gaps["next"] = was?.next.branch() ?? new Grown(), parked: Gaps["parked"] = was?.parked.branch() ?? new Grown(); let others = was?.others ?? null;
  const count = (h: Held, n: number) => { positions.set(h.id, n); team.hidden.delete(h.id); if (parked.get(h.id)) parked.set(h.id, false); };
  const refuse = (h: Held, code: RefusalCode, n: number) => verdicts.set(h.id, { status: "refused", code, n });
  const waits = (code: ReturnType<Team["judge"]>): boolean => code !== null && code !== "checking" && REFUSAL_RULES[code].outcome === "hold";
  const change = (h: Held, c: Change, n: number): void => {
    for (let x: Parked | null | undefined = { h, c, n }; x; ) x = one(x);
  };
  /** Judges one, and gives back the one after it in its row if that was waiting for it. */
  const one = (x: Parked): Parked | null | undefined => {
    const { h, c, n } = x, sig = known(h), row = sig === "ok" ? team.row(h, c) : sig === "bad" ? "BAD_SIGNATURE" : "UNKNOWN_DEVICE", key = place(c.scope, c.device);
    if (row === "SEQ_GAP") { parked.set(h.id, true); next.set(`${key}/${c.dseq}`, x); return; }
    if (row !== null && row !== "checking") { if (waits(row)) { parked.set(h.id, true); others = { x, before: others }; } else { count(h, n); refuse(h, row, n); } return; }
    const own = team.isOwners(c.device);
    if (full || own) { // for "who had which right then" only the owner's own changes matter (5.5)
      const { code, claims } = team.access(c, h, chains);
      if (waits(code)) { parked.set(h.id, true); others = { x, before: others }; return; }
      if (!team.acts(c.device)) unproven.add(h.id);
      if (code !== null && code !== "checking" && !(code === "NO_ACCESS" && claims.list)) refuse(h, code, n);
      else if (code || claims.marks.length || claims.settled) { refuse(h, "NO_ACCESS", n); open.push({ h, c, n, claims, again: code !== null }); }
      else { verdicts.set(h.id, { status: "accepted", n }); if (own) team.ownerSaw(false); }
    }
    count(h, n);
    team.heads.set(key, { dseq: c.dseq, id: h.id }); // the row goes on, whatever the verdict
    const after = `${key}/${c.dseq + 1}`, waiting = next.get(after);
    if (waiting) next.set(after, null);
    return waiting;
  };
  let above = start?.folded.above ?? 0;
  for (let at = start?.index ?? 0; at < line.length; at++) {
    const o = orderAt(at), order = o.rec as Order;
    if (at === 0 || (orderAt(at - 1).rec as Order).term !== order.term) {
      for (const c of line.carried) if (c.at === at) team.carry(c);
      line.naming(team, order.term, order.keeper);
      if (team.named.get(order.term)?.rank === 0) { above = order.term; if (at >= line.from) beside(above); }
    }
    if (at === Math.max(line.from, start?.index ?? 0)) beside(above);
    team.keeper = order.keeper; team.term = order.term; team.orders.set(o.id, [order.n, order.n + order.items.length - 1]); team.order = o.id;
    for (let i = 0; i < order.items.length; i++) {
      const item = order.items[i]!, n = order.n + i, h = get(item.id);
      if (!stopped) judgedTo = n;
      if (positions.has(item.id) || parked.get(item.id)) continue; // numbered twice: the first counts
      // Not here; or numbered under a scope that is not its own. Whoever may not hold it cannot know the second from the first, so both are a hole.
      if (!h || h.scope !== item.scope) {
        // In a private scope nobody waits for ever for a record that perhaps never was: a later term steps over the hole (4.3).
        const passed = item.scope !== "team" && order.term < lastTerm;
        missing.set(missing.size, { ...item, n, ...(passed ? { passed } : {}) });
        if (item.scope === "team") stopped = true; else { holeIn = order.term; if (!passed) broken.set(item.scope, true); }
        continue;
      }
      if (h.rec.type === "order" || h.rec.type === "team_genesis") continue; // a wrong order item says nothing
      if (stopped || broken.has(h.scope)) { count(h, n); verdicts.set(h.id, { status: "waiting", code: "SEQ_GAP", n }); continue; }
      team.at = n;
      if (h.rec.type === "change") { change(h, h.rec, n); continue; }
      count(h, n);
      const sig = known(h), said = sig === "ok" ? team.judge(h) : sig === "bad" ? "BAD_SIGNATURE" : "UNKNOWN_DEVICE", code = undone.has(h.id) ? "NOT_MEMBER" : said === "NOT_MEMBER" && kept.has(h.id) ? null : said;
      if (code === null) {
        // Before it works, since a removal of the owner's own takes nobody out of the count; after it, for the people it changed.
        const own = team.signedByOwner(h) && BY_HAND.includes(h.rec.type);
        team.apply(h); if (own) team.ownerSaw();
        verdicts.set(h.id, { status: "accepted", n });
        if (others) { const all: Parked[] = []; for (let o: Gaps["others"] = others; o; o = o.before) all.push(o.x); others = null; for (const x of all.reverse()) change(x.h, x.c, x.n); }
      } else { refuse(h, code === "checking" ? "NOT_MEMBER" : code, n); if (sig === "ok") team.refused(h); }
    }
  }
  for (const c of line.carried) if (c.at === line.length) team.carry(c);
  if (line.length <= line.from && line.from !== Infinity) beside(above);
  // A later record of the same removal, or of the list of rights, may name more of what was held, and a private scope has the last word on its own (5.1).
  for (const { h, c, n, claims, again } of open) {
    const code = covered(claims, h, c, chains) ?? (again && claims.list ? team.mayWrite(claims.list, h, c, chains) : null);
    verdicts.set(h.id, code === null ? { status: "accepted", n } : code === "checking" ? { status: "checking", n } : { status: "refused", code, n });
  }
  return { team, verdicts, positions, get missing() { return [...missing.values()]; }, unproven, judgedTo: stopped ? judgedTo - 1 : judgedTo, above, whole: !open.length, gaps: { missing, next, others, parked, broken, stopped, holeIn } };
}

/** Records signed with the owner's own key work without a number: one per turn, the smallest id (CONTRACT 5.4). */
export function takeTurns(team: Team, loose: Held[], tell: (h: Held, v: Verdict) => void = () => {}): void {
  const open = new Set(loose);
  for (let again = true; again;) {
    again = false;
    const next = [...open].filter((h) => team.judge(h) === null).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (!next) break;
    team.apply(next); tell(next, { status: "now" }); open.delete(next); again = true;
  }
  for (const h of open) {
    const code = team.judge(h) as RefusalCode;
    team.refused(h);
    tell(h, code === "NEEDS_RECORD" ? { status: "waiting", code } : { status: "refused", code });
  }
}
