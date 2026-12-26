// The team's state and a verdict for every record, from nothing but the set of records held (CONTRACT 0.8).
// This is the plain reference: it starts from the beginning each time.
import {
  PROVISIONAL_KINDS, REFUSAL_RULES, type AclSet, type Change, type ControlRecord, type DeviceRetire, type MemberRemove, type Order, type ControlState, type DeviceId, type DocId,
  type PersonId, type RefusalCode, type Rid, type ScopeId, type TeamGenesis, type TeamId, type Upto,
} from "../contract.ts";
import { signedWith, type Held } from "./records.ts";
import { Chains } from "./chains.ts";
import { fold, takeTurns, type Folded, type Verdict } from "./fold.ts";
import { settleTerms, type Terms } from "./terms.ts";
import { covered, place, type Claims, type Judged, type Mark, type Team } from "./state.ts";

export type { Verdict } from "./fold.ts";

/** Departures and lowerings that work before they have a number. They hold for connections and for changes without a number, never for numbered ones. */
export interface Early { people: Map<PersonId, Mark>; devices: Map<DeviceId, Mark>; left: Map<string, Mark>; lower: Map<DocId, AclSet[]>; /** no longer admins */ demoted: Set<PersonId>; revoked: Set<string>; stopped: Set<Rid> }
export interface Evaluation {
  state: ControlState;
  verdicts: Map<Rid, Verdict>;
  /** What the numbers alone say; the keeper goes on from here. */
  ordered: Team;
  /** The same, after what the owner's own key did without a number, and with new scopes and documents that wait for theirs. */
  now: Team;
  early: Early;
  terms: Terms;
  positions: Map<Rid, number>;
  missing: Folded["missing"];
  judgedTo: number;
  /**
   * Changes a computer wrote before anyone had confirmed it for the team, as it was at each change's own place. They may only add. The
   * sealed content is for whoever opens it: an edit of a message, a deletion in a text, or a change of someone's task has no effect then.
   */
  unproven: Set<Rid>;
  /** Removals that had their number first in an earlier term, by someone whom the order now puts out before: both stay (5.1). */
  kept: Set<Rid>;
  /** While this computer waits between two sides (6.3): all as it is on each of them. Else none. */
  views: () => Evaluation[];
  /** The sides that are not its own, also when it stands on one. */
  others: () => Evaluation[];
  /** The state after this order and all it goes on from, controls only. The team's id: the beginning. */
  at: (id: Rid) => Folded;
  chains: Chains;
  /** Held records that had a number, lost it through a new keeper's cut, and have none again yet: in their old order. */
  lost: { id: Rid; term: number; n: number }[];
}

const NO_NUMBER_NEEDED = new Set(["recovery_set", "key_grant"]);
const waits = (code: RefusalCode): boolean => REFUSAL_RULES[code].outcome === "hold";
const asVerdict = (code: RefusalCode): Verdict => ({ status: waits(code) ? "waiting" : "refused", code });
const addMark = <K>(m: Map<K, Mark>, k: K, upto: Upto, keep: Rid[] = []): void => {
  const have = m.get(k) ?? { uptos: [], keep: new Set<Rid>() };
  have.uptos.push(upto); for (const id of keep) have.keep.add(id);
  m.set(k, have);
};

/** `pins`: see World.pins. The answer depends on the records alone, except while a keeper has contradicted itself (CONTRACT 4.3). */
/** `inside`: as it is on one of two sides; that one is not divided again. */
export function evaluate(team: TeamId, records: Iterable<Held>, pins: () => Rid[] = () => [], past: () => { stood: Rid[]; declined: Rid[] } = () => ({ stood: [], declined: [] }), inside = false): Evaluation {
  const byId = new Map<Rid, Held>(), of = { change: [] as Held[], order: [] as Held[], assign: [] as Held[], start: [] as Held[], other: [] as Held[] };
  const keyOf = new Map<DeviceId, string>();
  for (const h of records) {
    if (byId.has(h.id)) continue;
    byId.set(h.id, h);
    const r = h.rec;
    // An id is the hash of its key, so it does not matter whether the record that shows the key is itself good.
    if (r.type === "member_add") for (const d of r.devices) keyOf.set(d.device, d.sign_pub);
    if (r.type === "device_add" || r.type === "owner_return") keyOf.set(r.new_device.device, r.new_device.sign_pub);
    if (r.type !== "team_genesis") of[r.type === "change" || r.type === "order" ? r.type : r.type === "keeper_assign" ? "assign" : r.type === "term_start" ? "start" : "other"].push(h);
  }
  const genesis = byId.get(team);
  if (!genesis || genesis.rec.type !== "team_genesis" || !signedWith(genesis, genesis.rec.owner.sign_pub)) throw new Error("no genesis");
  const g: TeamGenesis = genesis.rec;
  keyOf.set(g.owner.device, g.owner.sign_pub);
  const signedBy = (h: Held, d: DeviceId) => { const key = keyOf.get(d); return key === undefined ? "unknown" : signedWith(h, key) ? "ok" : "bad"; };
  /** Three records may be signed with a recovery key; that key is named in them, so only its right is in question, and `judge` asks for it. */
  const known = (h: Held) => {
    const r = h.rec as ControlRecord | Change;
    if ((r.type === "owner_return" || r.type === "rescue_replace" || r.type === "owner_stop" || r.type === "keeper_assign") && r.recovery !== undefined)
      return signedWith(h, r.recovery) ? "ok" : "bad";
    return signedBy(h, r.device);
  };

  const get = (id: Rid) => byId.get(id), chains = new Chains(of.change.filter((h) => known(h) === "ok"));
  const voices = (scope: ScopeId): ReadonlySet<DeviceId> => {
    const said = new Set<DeviceId>();
    for (const key of chains.rows.keys()) if (key.startsWith(`${scope}/`)) said.add(key.slice(scope.length + 1));
    for (const h of of.other) if (h.scope === scope && known(h) === "ok") said.add((h.rec as ControlRecord).device);
    return said;
  };
  const terms = settleTerms({
    genesis, keeper: g.keeper, assigns: of.assign, starts: of.start, orders: of.order,
    rights: of.other.filter((h) => ["device_add", "device_retire", "recovery_set", "owner_return", "rescue_replace", "member_remove", "member_leave"].includes(h.rec.type)).filter((h) => known(h) === "ok"),
    signature: signedBy,
    assignSigned: (h) => known(h),
    walk: (line, start) => fold(genesis, line, get, known, chains, false, { voices }, start), pins, past, get, stops: of.other.filter((h) => h.rec.type === "owner_stop" && known(h) === "ok"),
  });
  const at: Evaluation["at"] = (id) => fold(genesis, terms.lineTo(id), get, known, chains, false, { voices });
  const walk = (kept?: Set<Rid>, undone?: Set<Rid>) => fold(genesis, terms.line, get, known, chains, true, { voices, kept, undone });
  let f = walk();
  const kept = bothStay(f, terms, of.other, at);
  let undone = new Set<Rid>();
  if (kept.size) { f = walk(kept); undone = ownerDecides(f, kept, of.other.filter((h) => known(h) === "ok")); if (undone.size) f = walk(kept, undone); }
  const { verdicts, positions } = f;
  verdicts.set(genesis.id, { status: "accepted" });
  for (const [id, v] of terms.verdicts) verdicts.set(id, positions.has(id) && v.status === "now" ? { status: "accepted", n: positions.get(id) } : { ...v, ...(positions.has(id) ? { n: positions.get(id) } : {}) });

  // ---- records without a number ----
  // Between two sides: what has a number on one of them waits with it, and changes nothing meanwhile.
  const apart = new Set<Rid>(terms.sides?.waits ? terms.sides.ways.flatMap((x) => terms.pathTo(x.tip)).flatMap((o) => (o.rec as Order).items).map((i) => i.id).filter((id) => !positions.has(id)) : []);
  // Documents and keys are no question of who is in: they go on (6.3).
  for (const h of of.other) if (h.rec.type === "doc_create" || h.rec.type === "key_grant") apart.delete(h.id);
  for (const h of of.other) if (apart.has(h.id)) verdicts.set(h.id, { status: "waiting", code: "TERM_UNKNOWN" });
  const loose = of.other.filter((h) => !positions.has(h.id) && !apart.has(h.id)), good: Held[] = [];
  for (const h of loose) {
    const sig = known(h);
    if (sig === "ok") good.push(h);
    else verdicts.set(h.id, asVerdict(sig === "bad" ? "BAD_SIGNATURE" : "UNKNOWN_DEVICE"));
  }
  f.team.keeper = terms.keeper;
  const turns = good.filter((h) => h.rec.type === "owner_return" || h.rec.type === "rescue_replace");
  const now = turns.length ? f.team.clone() : f.team;
  if (turns.length) takeTurns(now, turns, (h, v) => verdicts.set(h.id, v));
  const early: Early = { people: new Map(), devices: new Map(), left: new Map(), lower: new Map(), demoted: new Set(), revoked: new Set(), stopped: new Set() };
  for (const h of good) {
    const r = h.rec as ControlRecord;
    if (r.type === "owner_return" || r.type === "rescue_replace" || r.type === "rekey") continue;
    // Whether the signer may do this is judged on numbers only, never on another record that has none (5.2).
    const code = undone.has(h.id) ? "NOT_MEMBER" : now.judge(h), stays = code === "NOT_MEMBER" && kept.has(h.id);
    if (code !== null && !stays) { verdicts.set(h.id, code === "checking" ? { status: "checking" } : asVerdict(code)); continue; }
    const atOnce = now.tightens(r);
    verdicts.set(h.id, { status: atOnce || NO_NUMBER_NEEDED.has(r.type) ? "now" : "waiting" });
    if (r.type === "acl_set") early.lower.set(r.doc, [...(early.lower.get(r.doc) ?? []), r]); // person by person: whom it lowers it lowers now
    if (!atOnce) continue;
    if (r.type === "member_remove") { addMark(early.people, r.person, r.upto, r.keep); for (const d of now.goesWith(r.person, r.stay, now.isOwners(r.device))) addMark(early.devices, d, {}); }
    else if (r.type === "member_leave") addMark(early.people, now.deviceOwner.get(r.device)!, r.upto, r.keep);
    else if (r.type === "device_retire") { addMark(early.devices, r.old_device, r.upto, r.keep); for (const d of now.takenAlong(r.old_device, r.stay)) addMark(early.devices, d, {}); }
    else if (r.type === "scope_remove" || r.type === "scope_leave") addMark(early.left, place(r.scope, r.person), r.upto, r.keep);
    else if (r.type === "role_set") early.demoted.add(r.person);
    else if (r.type === "invite_revoke") early.revoked.add(r.invite_id);
    else if (r.type === "owner_stop") early.stopped.add(r.claim);
  }
  for (const h of good) if (h.rec.type === "rekey") {
    const code = now.judge(h, goneEarly(now, early, h.scope));
    verdicts.set(h.id, code === null ? { status: "now" } : code === "checking" ? { status: "checking" } : asVerdict(code));
  }
  const soon = newPlaces(now, good.filter((h) => verdicts.get(h.id)!.status !== "refused"), early, verdicts);
  const typed = of.change.filter((h) => !positions.has(h.id));
  looseChanges(typed, team, soon, early, chains, known, verdicts);
  for (const h of typed) if (!soon.acts((h.rec as Change).device)) f.unproven.add(h.id);
  const lost: Evaluation["lost"] = [], listed = new Set<Rid>();
  for (const o of terms.aside) if (o.rec.type === "order") for (const [i, x] of o.rec.items.entries()) if (!positions.has(x.id) && !listed.has(x.id) && byId.has(x.id)) { listed.add(x.id); lost.push({ id: x.id, term: o.rec.term, n: o.rec.n + i }); }
  let each: Evaluation[] | null = null;
  const others = () => (each ??= inside ? [] : (terms.sides?.ways ?? []).filter((x) => !x.mine).map((x) => evaluate(team, byId.values(), () => [x.tip], () => ({ stood: [], declined: terms.sides!.ways.filter((y) => y !== x && y.first).map((y) => y.first) }), true))), views = () => (terms.sides?.waits ? others() : []);
  // A word that counts on one of the sides is shown; which people are out is not decided here.
  if (terms.sides?.waits && !inside) for (const h of typed) { const v = verdicts.get(h.id)!; if (v.status !== "now" && views().some((x) => ["accepted", "now"].includes(x.verdicts.get(h.id)?.status ?? ""))) verdicts.set(h.id, { status: "now" }); }
  return { state: describe(f.team, terms, early.demoted), lost, verdicts, ordered: f.team, now: soon, early, terms, positions, missing: f.missing, unproven: f.unproven, kept, views, others, at, judgedTo: f.judgedTo, chains };
}

/**
 * Two admins remove each other. The numbers said who was first, and a later keeper, who chooses where to begin, must not be able to turn that
 * round: a removal that counted in any order held here goes on counting, even if its signer is out by the present one. A term that a
 * computer of the owner started settles it (CONTRACT 5.1).
 */
function bothStay(f: Folded, terms: Terms, controls: Held[], at: Evaluation["at"]): Set<Rid> {
  const kept = new Set<Rid>();
  if (!terms.aside.length) return kept;
  const out = controls.filter((h) => { const r = h.rec; return (r.type === "member_remove" || r.type === "device_retire") && (f.verdicts.get(h.id) ? f.verdicts.get(h.id)!.code === "NOT_MEMBER" : f.team.judge(h) === "NOT_MEMBER"); });
  if (!out.length) return kept;
  const since = terms.startedBy((d) => f.team.isOwners(d)), ids = new Set(out.map((h) => h.id)), seen = new Set<Rid>();
  for (const o of [...terms.aside].reverse()) { // the longest histories first; what they hold need not be walked again
    if ((o.rec as Order).term < since || seen.has(o.id)) continue;
    const path = terms.pathTo(o.id);
    for (const h of path) seen.add(h.id);
    if (!path.some((h) => (h.rec as Order).items.some((i) => ids.has(i.id)))) continue;
    const v = at(o.id).verdicts;
    for (const id of ids) if (v.get(id)?.status === "accepted") kept.add(id);
  }
  return kept;
}

/**
 * Of two people, or two computers, that put each other out: once the owner removes one of them by a record of their own, what that one had
 * done to the other is undone. `kept` loses it as well.
 */
function ownerDecides(f: Folded, kept: Set<Rid>, controls: Held[]): Set<Rid> {
  const undone = new Set<Rid>(), t = f.team, stands = (h: Held) => { const v = f.verdicts.get(h.id); return v ? v.status === "accepted" : t.judge(h) === null; };
  const removals = controls.filter((h) => h.rec.type === "member_remove" || h.rec.type === "device_retire");
  /** Does `a` put out who signed `b`? */
  const hits = (a: Held, b: Held): boolean => { const r = a.rec as MemberRemove | DeviceRetire, by = (b.rec as DeviceRetire).device; return r.type === "member_remove" ? r.person === t.deviceOwner.get(by) : r.old_device === by; };
  const byOwner = removals.filter((h) => t.isOwners((h.rec as DeviceRetire).device) && stands(h));
  if (!byOwner.length) return undone;
  for (const k of removals) if (kept.has(k.id)) for (const x of removals) if (!kept.has(x.id) && hits(x, k) && hits(k, x) && stands(x)) {
    const [first, second] = [k, x].map((h) => byOwner.some((o) => o !== k && o !== x && hits(o, h)));
    if (first !== second) undone.add(first ? k.id : x.id);
  }
  for (const id of undone) kept.delete(id);
  return undone;
}

/** Computers whose going has no number yet: a new key without a number leaves them out. */
export const goneEarly = (now: Team, early: Early, scope: ScopeId) => (d: DeviceId): boolean => { const p = now.deviceOwner.get(d)!; return early.devices.has(d) || early.people.has(p) || early.left.has(place(scope, p)); };

/**
 * A new scope or document takes nothing from anyone and gives nothing that was there before, so people may use it before it has a number,
 * like typing. Judged on numbers, except that a document may lie in a scope that is itself new. Two records with
 * one id mean the same thing, since the id comes from what they say: they count as one, the smaller.
 */
function newPlaces(now: Team, good: Held[], early: Early, verdicts: Map<Rid, Verdict>): Team {
  const first = new Map<string, Held>(), name = (h: Held) => (h.rec.type === "scope_create" ? h.rec.scope : h.rec.type === "doc_create" ? h.rec.doc : "");
  const list = good.filter((h) => {
    if (h.rec.type !== "scope_create" && h.rec.type !== "doc_create") return false;
    if (!(first.get(name(h))?.id! < h.id)) first.set(name(h), h);
    return true;
  }).filter((h) => first.get(name(h)) === h).sort((a, b) => Number(a.rec.type === "doc_create") - Number(b.rec.type === "doc_create"));
  if (!list.length) return now;
  const soon = now.clone();
  for (const h of list) {
    const { device } = h.rec as ControlRecord, gone = [early.devices.get(device), early.people.get(now.deviceOwner.get(device) ?? "")];
    if (!gone.every((m) => !m || m.keep.has(h.id)) && !soon.vouched(h)) continue;
    if (soon.judge(h) !== null) continue;
    soon.apply(h); verdicts.set(h.id, { status: "now" });
  }
  return soon;
}

/** Changes without a number, each computer's row in its own order. */
function looseChanges(changes: Held[], team: TeamId, now: Team, early: Early, chains: Chains, known: (h: Held) => string, verdicts: Map<Rid, Verdict>): void {
  const rows = new Map<string, Held[]>();
  for (const h of changes) {
    const c = h.rec as Change, sig = known(h);
    if (sig !== "ok") { verdicts.set(h.id, asVerdict(sig === "bad" ? "BAD_SIGNATURE" : "UNKNOWN_DEVICE")); continue; }
    const key = place(c.scope, c.device), row = rows.get(key);
    if (row) row.push(h); else rows.set(key, [h]);
  }
  for (const [key, row] of rows) {
    row.sort((a, b) => (a.rec as Change).dseq - (b.rec as Change).dseq || (a.id < b.id ? -1 : 1)); // two of one number, each named by someone: the smaller id
    const numbered = now.heads.get(key)?.dseq ?? 0, fork = chains.fork(key);
    let head = now.heads.get(key) ?? { dseq: 0, id: team };
    for (const h of row) {
      const c = h.rec as Change, { code, claims } = access(c, h, now, early, chains);
      let v: Judged = c.dseq <= numbered ? "EQUIVOCATION" : null;
      // One number used twice: nothing later counts until a departure names which of the two it held.
      if (!v && c.dseq >= fork && ![...claims.marks, ...(claims.settled?.by ? [claims.settled.by] : [])].some((m) => m.uptos.some((u) => chains.covers(u, h, c) === "yes"))) v = "EQUIVOCATION";
      if (!v && c.dseq > head.dseq + 1) v = "SEQ_GAP";
      if (!v && c.dprev !== head.id) v = "EQUIVOCATION";
      if (!v) { head = { dseq: c.dseq, id: h.id }; v = code !== null && code !== "checking" ? code : covered(claims, h, c, chains) ?? code; }
      verdicts.set(h.id, v === null ? { status: PROVISIONAL_KINDS.includes(c.kind) ? "now" : "waiting" } : v === "checking" ? { status: "checking" } : asVerdict(v));
    }
  }
}
function access(c: Change, h: Held, now: Team, early: Early, chains: Chains): { code: Judged; claims: Claims } {
  const a = now.access(c, h, chains, early.lower.get(c.doc)), person = early.people.get(c.author), device = early.devices.get(c.device);
  /** One departure recorded twice, with and without a number, is still one: what either had held counts. */
  const add = (m: Mark | undefined, numbered: Mark | undefined) => {
    if (!m) return;
    const at = numbered ? a.claims.marks.indexOf(numbered) : -1;
    if (at < 0) a.claims.marks.push(m); else a.claims.marks[at] = { uptos: [...numbered!.uptos, ...m.uptos], keep: numbered!.keep };
  };
  if (c.scope === "team") { add(person, now.gonePeople.get(c.author)?.mark); add(device, now.goneDevices.get(c.device)); }
  else {
    if (person || device) a.claims.settled ??= { by: null };
    add(early.left.get(place(c.scope, c.author)), now.scopes.get(c.scope)?.left.get(c.author));
  }
  return a;
}

function describe(t: Team, terms: Terms, demoted: ReadonlySet<PersonId>): ControlState {
  const obj = <V>(entries: Iterable<[string, V]>): Record<string, V> => Object.fromEntries(entries);
  return {
    team: t.id, name: t.name,
    members: obj([...t.people].map(([id, p]) => [id, { person: id, name: p.name, role: p.role === "admin" && demoted.has(id) ? "member" : p.role, devices: [...p.devices.values()] }])),
    removed: { persons: [...t.gonePeople.keys()], devices: [...t.goneDevices.keys()] },
    scopes: obj([...t.scopes].map(([id, s]) => [id, { members: [...s.members], creator: s.creator, kind: s.kind, epoch: s.epoch, kid: s.kid, needs_key: s.needsKey }])),
    docs: obj([...t.docs].map(([id, d]) => [id, { dkind: d.dkind, scope: d.scope, acl: d.acls.at(-1)!.acl, creator: d.creator }])),
    term: terms.term, keeper: terms.keeper, keeper_started: terms.started, keeper_split: terms.split,
    ...(t.standby ? { standby: t.standby } : {}), order_head: terms.head,
  };
}

// ---- who is here right now, for connections and for sending (CONTRACT 3.2) ----
const isHere = (e: Evaluation, d: DeviceId): boolean => e.now.deviceHere(d) && !e.early.devices.has(d) && !e.early.people.has(e.now.deviceOwner.get(d)!);
/** While this computer waits between two sides: here on one of them, so what it says is listened to. What it gets: `mayReceive`. */
export const deviceIsHere = (e: Evaluation, d: DeviceId): boolean => { const v = e.views(); return v.length ? v.some((x) => isHere(x, d)) : isHere(e, d); };
/** Here, or on another side that this computer knows of: listened to. */
export const isHeard = (e: Evaluation, d: DeviceId): boolean => deviceIsHere(e, d) || e.others().some((v) => isHere(v, d));
/** Still in the team, also by what has no number yet. */
export const personIsHere = (e: Evaluation, p: PersonId): boolean => e.now.people.has(p) && !e.early.people.has(p);
/** Who waits between two sides gives only to those who are in on both: whoever is out on one may be out by right (6.3). */
export function mayReceive(e: Evaluation, d: DeviceId, scope: ScopeId): boolean { const v = e.views(); return v.length ? v.every((x) => may(x, d, scope)) : may(e, d, scope); }
/** May this computer itself have it? On one side is enough. */
export const mayHold = (e: Evaluation, me: DeviceId, scope: ScopeId): boolean => { const v = e.views(); return v.length ? v.some((x) => may(x, me, scope)) : may(e, me, scope); };
function may(e: Evaluation, d: DeviceId, scope: ScopeId): boolean {
  if (!isHere(e, d)) return false;
  if (scope === "team" || d === e.terms.keeper || d === e.now.standby) return true;
  const person = e.now.deviceOwner.get(d)!;
  return !!e.now.scopes.get(scope)?.members.has(person) && e.now.confirmed(d, scope) && !e.early.left.has(place(scope, person));
}
