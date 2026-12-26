// The words a screen may use (CONTRACT 6.5), worked out from the records and from what other computers have reported to be on their disks.
// They can go backwards: a number of an older term says nothing until the new keeper's cut has kept it.
import type { Change, DeviceId, Heads, Order, PersonId, RefusalCode, Rid } from "../contract.ts";
import { deviceIsHere, type Evaluation } from "./evaluate.ts";
import type { RecordSet } from "./held.ts";
import type { Held } from "./records.ts";
import type { Sides } from "./terms.ts";

export type Reports = ReadonlyMap<DeviceId, Heads>;
export type Word =
  | { word: "Saved here" } | { word: "Saved here and with"; people: PersonId[] } | { word: "Saved for everyone" }
  | { word: "Official" } | { word: "Official on one computer" } | { word: "Being checked" }
  | { word: "Not added"; code: RefusalCode };
export interface Status { status: Word; /** An official number that was another one before (6.5). Never replaced silently. */ numberChanged?: { was: number; is: number } }

const OFFICIAL = ["approval", "official", "snapshot"];

/** Did that computer report this very change to be on its disk? */
export function reportedChange(set: RecordSet, theirs: Heads | undefined, h: Held): boolean {
  const c = h.rec as Change, row = theirs && Object.hasOwn(theirs.seqs, c.scope) ? theirs.seqs[c.scope]! : undefined;
  return !!row && Object.hasOwn(row, c.device) && set.now.chains.covers({ [c.scope]: { [c.device]: row[c.device]! } }, h, c) === "yes";
}
/** Did it report the order that gave this number? */
export function reportedNumber(set: RecordSet, theirs: Heads | undefined, n: number): boolean {
  const at = theirs && set.get(theirs.orders.id);
  return !!at && set.now.verdicts.get(at.id)?.status === "accepted" && at.rec.type === "order" && at.rec.n + at.rec.items.length - 1 >= n;
}
export function statusOf(set: RecordSet, me: DeviceId, reports: Reports, id: Rid): Status {
  const e = set.now, h = set.get(id), v = h && e.verdicts.get(id);
  if (!h || !v || h.rec.type !== "change") return { status: { word: "Saved here" } };
  if (v.status === "refused") return { status: { word: "Not added", code: v.code! } };
  if (v.status === "checking") return { status: { word: "Being checked" } };
  const c = h.rec, n = v.status === "accepted" && e.terms.started && !e.terms.split && !e.terms.sides?.waits ? v.n! : null, // while the main computer has contradicted itself, no number is a promise
     changed = OFFICIAL.includes(c.kind) && n !== null ? before(set, id, n) : undefined;
  const both = (d: DeviceId) => d === me || (reportedChange(set, reports.get(d), h) && n !== null && reportedNumber(set, reports.get(d), n));
  const done = (status: Word): Status => ({ status, ...(changed ? { numberChanged: changed } : {}) });
  const others = [...new Set([...reports.keys(), me])].filter((d) => d !== c.device);
  if (OFFICIAL.includes(c.kind) && n !== null && both(e.terms.keeper)) {
    const standby = e.now.standby;
    if (standby && standby !== e.terms.keeper) { if (both(standby)) return done({ word: "Official" }); }
    else return done({ word: "Official on one computer" });
  }
  if (n !== null && others.some(both)) return done({ word: "Saved for everyone" });
  const inside = c.scope === "team" ? null : e.now.scopes.get(c.scope)?.members, // the main computer holds it too, but cannot read it: it is no reader to name
    people = [...new Set(others.filter((d) => d !== me && deviceIsHere(e, d) && reportedChange(set, reports.get(d), h)).map((d) => e.now.deviceOwner.get(d)!))].filter((p) => p !== c.author && (!inside || inside.has(p)));
  return done(n === null && people.length ? { word: "Saved here and with", people: people.sort() } : { word: "Saved here" });
}
/** The number it had in an order that is no longer in force. */
function before(set: RecordSet, id: Rid, is: number): { was: number; is: number } | undefined {
  for (const o of [...set.now.terms.aside].reverse()) { const r = o.rec as Order, i = r.items.findIndex((x) => x.id === id); if (i >= 0 && r.n + i !== is) return { was: r.n + i, is }; }
}
/**
 * For the bar at the top: is anybody numbering, and how much waits for it? `hole`: the numbers go on, but a record that everybody here needs, or
 * everybody in one of this person's chats, is missing, so nothing after it counts yet. That is normal for a moment; the screen says it when it lasts a minute (4.3).
 * `stopped`: whoever named the main computer has lost the right to, by that record; what has a number keeps it, and the owner names the next (6.3).
 * `sides`: two histories exclude each other, and this computer waits until its person has chosen.
 */
export function waitingForKeeper(set: RecordSet, me: DeviceId, reachable: ReadonlySet<DeviceId>): { waits: number; hole?: true; /** the ids of what is missing */ lacks?: string[]; stopped?: NonNullable<Evaluation["terms"]["stopped"]>; sides?: Sides } | null {
  const e = set.now, { terms } = e, person = e.now.deviceOwner.get(me) ?? "", lacks = e.missing.filter((m) => !m.passed && (m.scope === "team" || e.now.scopes.get(m.scope)?.members.has(person))).map((m) => m.id), hole = lacks.length > 0;
  if (!hole && terms.started && !terms.split && !terms.stopped && !terms.sides?.waits && (terms.keeper === me || reachable.has(terms.keeper))) return null;
  let waits = 0;
  for (const h of set) if (h.rec.type === "change" && !e.positions.has(h.id) && ["now", "waiting"].includes(e.verdicts.get(h.id)!.status)) waits++;
  return { waits, ...(hole ? { hole, lacks } : {}), ...(terms.stopped ? { stopped: terms.stopped } : {}), ...(terms.sides?.waits ? { sides: terms.sides } : {}) };
}
