// The ordered state, and the rules of CONTRACT 3 to 5: who may sign what, and what a record does once it counts.
// `judge` never changes anything; `apply` is called only for a record `judge` let through.
import {
  LEVEL_RANK, NOTICE_WITNESSES, PERSON_MAX_DEVICES, TEAM_MAX_DEVICES, TEAM_MAX_PEOPLE, type Acl, type AclSet, type AnyRecord, type Change, type ControlRecord, type DeviceId, type DeviceKeys, type DocId, type DocKind,
  type Head, type InviteId, type KeeperAssign, type Level, type NewDevice, type OwnerClaim, type OwnerReturn, type PersonId, type RecoveryDrop, type RefusalCode, type Rekey, type RescueReplace, type Rid, type Role, type ScopeId,
  type TeamGenesis, type TeamId, type Upto, type Wrap,
} from "../contract.ts";
import { claimSigned, joinProven, recoveryAccepted, trustedSigned, type Held } from "./records.ts";
import type { Chains } from "./chains.ts";
import { Grown } from "./grown.ts";

/** One departure: what the person who recorded it had held. More than one record of it adds up. */
export interface Mark { uptos: Upto[]; keep: Set<Rid> }
/** A private scope's own word on a computer that left the team; null until the first ordered `rekey` there (CONTRACT 5.1). */
export interface Settled { by: Mark | null }
export interface Person { person: PersonId; name: string; role: Role; devices: Map<DeviceId, DeviceKeys> }
export interface Scope {
  kind: "team" | "group" | "project" | "chat"; creator: PersonId; members: Set<PersonId>;
  left: Map<PersonId, Mark>; departed: Map<DeviceId, Settled>; epoch: number; kid: string; needsKey: boolean;
  keys: string[]; // every key that was the present one, in order
  keyBy: DeviceId; // whose computer made the present one
  holders: Set<DeviceId>; // computers the present key was handed to
}
/** Each access list with what it replaced; a change covered by its `upto` is judged by the one before. */
export interface AclVersion { acl: Acl; upto: Upto }
export interface Doc { dkind: DocKind; scope: ScopeId; creator: PersonId; acls: AclVersion[] }
/** null: allowed. "checking": it depends on something that is still to come. */
export type Judged = RefusalCode | "checking" | null;
/** What still has to cover a change after everything ordered is known. */
export interface Claims { marks: Mark[]; settled?: Settled; /** the document's list of rights as it was at the change's place */ list?: { doc: Doc; at: number } }

/** What an ended right to name keepers still covers. Two records that end the same right: only what both name. */
const both = (a: Set<Rid> | undefined, b: Rid[]): Set<Rid> => new Set(a ? b.filter((x) => a.has(x)) : b);
/**
 * A computer that came by an invitation for someone (CONTRACT 5). Before someone has confirmed it for the team, it writes changes and may
 * retire itself, nothing else; before someone has for a private scope, it is not in there.
 */
export interface Unconfirmed { scopes: Set<ScopeId> }
const bare = ({ device, sign_pub, box_pub }: DeviceKeys): DeviceKeys => ({ device, sign_pub, box_pub });

export const place = (scope: ScopeId, device: DeviceId): string => `${scope}/${device}`;
const newMark = (upto: Upto = {}, keep: Rid[] = []): Mark => ({ uptos: [upto], keep: new Set(keep) });
const extend = (m: Mark, upto: Upto, keep: Rid[] = []): void => { m.uptos.push(upto); for (const id of keep) m.keep.add(id); };
export const levelIn = (acl: Acl, person: PersonId): number => LEVEL_RANK[Object.hasOwn(acl.people, person) ? acl.people[person]! : acl.default];
export const neededLevel = (c: Change): Level => (c.kind === "chat" ? "comment" : "edit");
export const onlyLowers = (from: Acl, to: Acl): boolean =>
  LEVEL_RANK[to.default] <= LEVEL_RANK[from.default] && [...Object.keys(from.people), ...Object.keys(to.people)].every((p) => levelIn(to, p) <= levelIn(from, p));

const MAX_UNCONFIRMED = 2;
/**
 * What only a person does, looking at the team. Only these say that the owner was there and saw who is in it (CONTRACT 5.5.4): LiOS signs the
 * others by itself as well, and a record does not show which of the two it was.
 */
export const BY_HAND: readonly string[] = ["member_add", "invite", "role_set", "member_remove", "recovery_set", "owner_stop", "standby_set"];
/** What a computer nobody has confirmed may write (CONTRACT 5). */
const ONLY_ADDING: readonly string[] = ["yjs", "chat", "task"];
/** Like structuredClone, which costs several times as much here: maps, sets, lists and plain objects; two places that held one thing hold one again. */
function copy<T>(x: T, seen: Map<object, unknown>): T {
  if (typeof x !== "object" || x === null || Object.isFrozen(x)) return x;
  const had = seen.get(x); if (had !== undefined) return had as T;
  if (x instanceof Map) { const m = new Map(); seen.set(x, m); for (const [k, v] of x) m.set(k, copy(v, seen)); return m as T; }
  if (x instanceof Set) { const s = new Set(x); seen.set(x, s); return s as T; }
  if (Array.isArray(x)) { const l: unknown[] = []; seen.set(x, l); for (const v of x) l.push(copy(v, seen)); return l as T; }
  const o: Record<string, unknown> = {}; seen.set(x, o); for (const k of Object.keys(x)) o[k] = copy((x as Record<string, unknown>)[k], seen); return o as T;
}
const own = <T>(x: T): T => copy(x, new Map());
export class Team {
  readonly id: TeamId; readonly name: string;
  owner: PersonId;
  ownerKey: string; // the owner's own recovery key; only a record signed with it may replace it
  turn = 0; // records signed with the owner's own key so far (CONTRACT 5.4)
  claims = new Map<Rid, { by: PersonId; claim: OwnerClaim; dead: boolean; n: number; seen: Set<PersonId>; asked: Set<PersonId>; late: Set<PersonId> }>();
  stopped = new Set<Rid>();
  claimIds = new Set<string>(); // each is good for one notice
  lastNo = 0; // position of the last owner_stop or owner_change
  /** Everyone who was an admin at any time since the owner last signed something that has a number (CONTRACT 5.5). */
  adminsSince = new Set<PersonId>();
  /** People let in since the owner last signed a control record that has a number, with who let them in (5.5.4). */
  sinceOwner = new Map<PersonId, Set<PersonId>>();
  /** People removed since then, with who did it: for the notice they count as asked and not seen (5.5.4). */
  removedSince = new Map<PersonId, Set<PersonId>>();
  /** Records that had a number, lost it through a cut the owner's own key did not make, and wait for a new one (5.5). */
  hidden = new Map<Rid, Held>();
  /** Numbered keeper_assigns of the owner, and which one names the keeper of each term. */
  ownAssigns = new Map<Rid, number>(); named = new Grown<number, { id: Rid; rank: number; key: string; all: { id: Rid; rank: number }[] }>();
  people = new Map<PersonId, Person>();
  deviceOwner = new Map<DeviceId, PersonId>(); // every device ever accepted, also the gone ones
  gonePeople = new Map<PersonId, { mark: Mark; was: Person }>();
  goneDevices = new Map<DeviceId, Mark>();
  /** These four grow with every record of their kind, so copies of a team share them: one of them is changed only through `scope_`, `doc_`, `invited_`. */
  scopes = new Grown<ScopeId, Scope>();
  docs = new Grown<DocId, Doc>();
  invites = new Grown<InviteId, { role: "member" | "admin"; pub: string; for?: PersonId; by: PersonId; used: boolean }>();
  revoked = new Set<InviteId>();
  recovery = new Map<string, { person: PersonId; box_pub: string }>();
  /** Recovery keys whose right ended, and the owner's computers that are out. Only the keeper_assigns named there still count (6.3). */
  dropped = new Map<string, Set<Rid>>();
  /** Who has signed anything in this scope, whether it counts or not. */
  voices: (scope: ScopeId) => ReadonlySet<DeviceId> = () => new Set();
  /** Changes of the owner in force, and where each has its number (6.3). */
  changes: { n: number; id: Rid; change: Rid }[] = [];
  /** What had its number before a change that is in force from elsewhere: the owner of that time signed it by right. */
  earlier = new Map<PersonId, ReadonlySet<Rid>>();
  ownKeys = new Set<string>(); // every key that was the owner's own
  trustedKeys = new Set<string>(); // every trusted person's key ever added
  ownerEnds = new Map<DeviceId, Set<Rid>>();
  ownerFrom = new Map<DeviceId, number>(); // a later owner's computers name keepers only for terms above this
  /** Who numbers right now, set by whoever walks the orders. */
  keeper: DeviceId; term = 1; at = 0; order: Rid = "";
  /** Orders walked so far, with their first and last position. Shared by copies: only the walk adds to it. */
  orders = new Grown<Rid, [number, number]>();
  addedBy = new Map<DeviceId, DeviceId>(); // which computer added this one
  addedPerson = new Map<PersonId, Set<PersonId>>(); // who let this person in: by adding them, or by the invitation
  letIn = new Map<DeviceId, Set<PersonId>>(); // who let this computer in for someone else, or made the invitation
  unconfirmed = new Map<DeviceId, Unconfirmed>();
  /** Computers of returns that lost their turn: they are nobody's, and what they wrote counts only as far as a winner named it. */
  lost = new Map<DeviceId, { person: PersonId; mark: Mark }>();
  standby?: DeviceId;
  heads = new Grown<string, Head>(); // last numbered change per scope and device

  constructor(genesis: Held) {
    const g = genesis.rec as TeamGenesis;
    this.id = genesis.id; this.name = g.name; this.owner = g.owner.person; this.ownerKey = g.recovery.sign_pub; this.keeper = g.keeper; this.ownKeys.add(this.ownerKey);
    const { person, name, ...keys } = g.owner;
    this.join_({ person, name, role: "owner", devices: new Map() }, [keys]);
    this.scopes.set("team", { kind: "team", creator: person, members: new Set([person]), left: new Map(), departed: new Map(), epoch: 1, kid: g.epoch1.kid, needsKey: false, keys: [g.epoch1.kid], keyBy: g.owner.device, holders: new Set(g.epoch1.wraps.map((w) => w.to)) });
    this.recovery.set(g.recovery.sign_pub, { person: g.recovery.person, box_pub: g.recovery.box_pub });
  }
  private join_(p: Person, devices: DeviceKeys[]): void {
    this.people.set(p.person, p);
    for (const d of devices) { p.devices.set(d.device, bare(d)); this.deviceOwner.set(d.device, p.person); }
    this.scope_("team")?.members.add(p.person);
  }

  /** One that goes on along another line. */
  branch(): Team { const t = this.clone(); t.orders = this.orders.branch(); t.hidden = new Map(); return t; }
  clone(): Team { return Object.assign(Object.create(Team.prototype), copy({ ...this, orders: null, hidden: null, named: null, voices: null, earlier: null, scopes: null, docs: null, invites: null, heads: null }, new Map()), { voices: this.voices, orders: this.orders, named: this.named.branch(), scopes: this.scopes.branch(), docs: this.docs.branch(), invites: this.invites.branch(), heads: this.heads.branch(), earlier: this.earlier, hidden: new Map(this.hidden) }); }

  private scope_(id: ScopeId): Scope | undefined { return this.scopes.own(id, own); }
  private doc_(id: DocId): Doc | undefined { return this.docs.own(id, own); }
  private invited_(id: InviteId) { return this.invites.own(id, own)!; }

  // ---- questions ----
  deviceHere(d: DeviceId): boolean { return !this.goneDevices.has(d) && this.people.has(this.deviceOwner.get(d) ?? ""); }
  isOwners(d: DeviceId): boolean { return this.deviceOwner.get(d) === this.owner; }
  /** With one of the owner's computers, or with the owner's own key. */
  signedByOwner(h: Held): boolean {
    const r = h.rec as ControlRecord;
    return "recovery" in r && r.recovery !== undefined ? this.ownKeys.has(r.recovery as string) : this.isOwners(r.device);
  }
  isRecoveryPerson(p: PersonId): boolean { return [...this.recovery.values()].some((k) => k.person === p); }
  /** May this computer sign more than changes? */
  acts(d: DeviceId): boolean { return this.unconfirmed.get(d)?.scopes.has("team") ?? true; }
  confirmed(d: DeviceId, scope: ScopeId): boolean { return scope === "team" || (this.unconfirmed.get(d)?.scopes.has(scope) ?? this.deviceOwner.has(d)); }
  /** Devices that hold a scope's key by right. */
  devicesIn(scope: ScopeId): DeviceKeys[] { return [...(this.scopes.get(scope)?.members ?? [])].flatMap((p) => [...this.people.get(p)!.devices.values()]).filter((d) => this.confirmed(d.device, scope)); }
  private reach_(scope: ScopeId, d: DeviceId): boolean { return this.deviceHere(d) && !!this.scopes.get(scope)?.members.has(this.deviceOwner.get(d)!) && this.confirmed(d, scope); }
  /** The signer's person, as they were if they are gone and this record was kept. */
  private signer_(h: Held, r: ControlRecord): Person | Judged {
    const pid = this.deviceOwner.get(r.device) ?? this.lost.get(r.device)?.person;
    if (pid === undefined) return "UNKNOWN_DEVICE";
    if (!this.deviceOwner.has(r.device) && !this.goneDevices.has(r.device)) return "NOT_MEMBER";
    const gone = this.gonePeople.get(pid), marks = [gone?.mark, this.goneDevices.get(r.device)].filter((m) => m !== undefined);
    if (marks.length && !marks.every((m) => m.keep.has(h.id)) && !this.vouched(h)) {
      const settled = this.scopes.get(h.scope)?.departed.get(r.device);
      if (!settled) return "NOT_MEMBER";
      if (!settled.by) return "checking";
      if (!settled.by.keep.has(h.id)) return "NOT_MEMBER";
    }
    return this.people.get(pid) ?? gone!.was;
  }
  /**
   * A private scope, or a document in one, whose maker went before it had a number. Whoever removed them could not know of it. It counts if
   * someone who is still there has signed anything in it: others live in it already, and it gives nobody anything that was there before (5.1).
   */
  vouched(h: Held): boolean {
    const r = h.rec;
    if ((r.type !== "scope_create" && r.type !== "doc_create") || h.scope === "team") return false;
    const maker = this.deviceOwner.get(r.device), inside = r.type === "scope_create" ? new Set(r.members) : this.scopes.get(h.scope)?.members;
    return !!inside && [...this.voices(h.scope)].some((d) => { const p = this.deviceOwner.get(d)!; return this.deviceHere(d) && p !== maker && inside.has(p) && this.confirmed(d, h.scope); });
  }
  private stands_(h: Held, r: ControlRecord, scope: Scope, p: Person): boolean {
    return scope.members.has(p.person) || !!scope.left.get(p.person)?.keep.has(h.id) || (scope.kind === "team" || scope.departed.has(r.device)) && !this.deviceHere(r.device);
  }
  private badRecovery_(wraps: Wrap[] | undefined, dropping: RecoveryDrop[] = []): boolean {
    return !!wraps?.some((w) => !this.recovery.has(w.to) || dropping.some((d) => d.sign_pub === w.to));
  }
  /**
   * Exactly the computers that belong in the scope: one too many reads what it should not, one too few is shut out on purpose.
   * `away`: for a key without a number, those whose removal has none yet either.
   */
  keyIsClean(scope: ScopeId, k: Rekey, drop?: RecoveryDrop[], away: (d: DeviceId) => boolean = () => false): boolean {
    const should = this.devicesIn(scope).filter((d) => !away(d.device)), to = new Set(k.wraps.map((w) => w.to));
    return k.wraps.length === should.length && to.size === should.length && should.every((d) => to.has(d.device)) && (scope === "team" ? !this.badRecovery_(k.recovery_wraps, drop) : !k.recovery_wraps?.length);
  }
  /**
   * The next number, a key never used here, on the last one its maker could open; every one between is stepped over (CONTRACT 5).
   * So a key that opens for nobody is stepped past. "NEEDS_RECORD": a key between them is missing.
   */
  private keyFits_(scope: Scope, k: Rekey): Judged {
    if (k.epoch > scope.epoch + 1) return "NEEDS_RECORD";
    return k.epoch === scope.epoch + 1 && scope.keys.includes(k.prev.kid) && !scope.keys.includes(k.kid) ? null : "ROLE_FORBIDDEN";
  }
  /** The computers that go with this one: those it added for the same person, and those they added, except `stay` (CONTRACT 5.1). */
  takenAlong(d: DeviceId, stay: DeviceId[] = []): DeviceId[] {
    const out: DeviceId[] = [], next = [d], person = this.deviceOwner.get(d);
    for (let x = next.pop(); x !== undefined; x = next.pop()) for (const [child, by] of this.addedBy) if (by === x && this.deviceOwner.get(child) === person && !stay.includes(child) && !out.includes(child) && child !== d) { out.push(child); next.push(child); }
    return out;
  }

  /** Computers of others that this person let in and that are still here. */
  letInBy(person: PersonId): DeviceId[] { return [...this.letIn].filter(([d, by]) => by.has(person) && this.deviceOwner.get(d) !== person && this.deviceHere(d)).map(([d]) => d); }
  /** Of those, the ones that go when the person is removed, with what they added in turn. The owner's and a trusted person's only by the owner's word. */
  goesWith(person: PersonId, stay: DeviceId[] = [], byOwner = false): DeviceId[] { return [...new Set(this.letInBy(person).filter((d) => { const p = this.deviceOwner.get(d)!; return !stay.includes(d) && (byOwner || (p !== this.owner && !this.isRecoveryPerson(p))); }).flatMap((d) => [d, ...this.takenAlong(d, stay)]))]; }
  /** Its own orders would decide about its going, or nobody would number: another keeper has to be named first (CONTRACT 5). */
  private takesKeeper_(devices: Iterable<DeviceId>): boolean { return [...devices].includes(this.keeper); }

  // ---- control records ----
  judge(h: Held, away?: (d: DeviceId) => boolean): Judged {
    const r = h.rec as ControlRecord;
    if (r.type === "keeper_assign" || r.type === "term_start") return null; // decided in terms.ts
    if (r.type === "owner_return" || r.type === "rescue_replace") return this.judgeTurn_(r);
    if (r.type === "owner_stop" && r.recovery !== undefined) return r.recovery === this.ownerKey ? null : "ROLE_FORBIDDEN";
    const p = this.signer_(h, r);
    if (p === null || typeof p === "string") return p;
    const owner = p.role === "owner" || !!this.earlier.get(p.person)?.has(h.id), admin = p.role === "admin", leads = owner || admin;
    if (!this.acts(r.device) && this.deviceHere(r.device) && !(r.type === "device_retire" && r.old_device === r.device)) return "ROLE_FORBIDDEN";
    const scope = this.scopes.get(h.scope);
    if (!scope && r.type !== "scope_create") return "NEEDS_RECORD";
    if (scope && h.scope !== "team" && r.type !== "scope_create" && !this.stands_(h, r, scope, p)) return "ROLE_FORBIDDEN";
    if ((h.scope !== "team" || r.type === "scope_create") && this.deviceHere(r.device) && !this.confirmed(r.device, h.scope)) return "ROLE_FORBIDDEN";
    switch (r.type) {
      case "recovery_set":
        if (!owner || r.drop.some((d) => d.sign_pub === this.ownerKey)) return "ROLE_FORBIDDEN";
        for (const a of r.add) {
          if (this.recovery.has(a.sign_pub)) return "ROLE_FORBIDDEN"; // once only: a drop that is on its way must not find it again after
          if (this.dropped.has(a.sign_pub) || this.gonePeople.has(a.person)) return "REMOVED_PRINCIPAL";
          if (!this.people.has(a.person)) return "UNKNOWN_DEVICE";
          if (!recoveryAccepted({ team: this.id, ...a }, a.accept) || !trustedSigned({ team: this.id, ...a }, a.rescue_sig, this.ownerKey)) return "ROLE_FORBIDDEN";
        }
        return r.recovery_wraps.every((w) => r.add.some((a) => a.sign_pub === w.to)) ? null : "BAD_RECIPIENT";
      case "invite": {
        if (!leads || (admin && r.role !== "member")) return "ROLE_FORBIDDEN";
        if (this.invites.has(r.invite_id)) return "INVITE_INVALID";
        return r.for === undefined ? null : this.newComputerFor_(r.for, admin);
      }
      case "invite_revoke": return leads ? null : "ROLE_FORBIDDEN";
      case "member_add": {
        if (!leads || (admin && r.role !== "member")) return "ROLE_FORBIDDEN";
        if (this.gonePeople.has(r.person) || r.devices.some((d) => this.goneDevices.has(d.device) || this.gonePeople.has(this.deviceOwner.get(d.device) ?? ""))) return "REMOVED_PRINCIPAL";
        if (r.devices.some((d) => this.deviceOwner.has(d.device))) return "INVITE_INVALID";
        if (this.people.size >= TEAM_MAX_PEOPLE || this.full_(r.devices.length)) return "LIMIT";
        const bad = this.invite_(h, r.invite_id, r.join_proof, { person: r.person, devices: r.devices }, (i) => i.for === undefined && i.role === r.role);
        return bad ?? (r.wraps.every((w) => r.devices.some((d) => d.device === w.to)) ? null : "BAD_RECIPIENT");
      }
      case "device_add": {
        const known = this.deviceOwner.get(r.new_device.device);
        if (this.gonePeople.has(r.person) || (known !== undefined && !this.deviceHere(r.new_device.device))) return "REMOVED_PRINCIPAL";
        if (!this.people.has(r.person)) return "UNKNOWN_DEVICE";
        if (known !== undefined) return "ROLE_FORBIDDEN";
        // Computers that nobody has confirmed do not take up the person's own places, and there are only a few of them at a time.
        const own = this.placesOf_(r.person), others = this.people.get(r.person)!.devices.size - own;
        if (this.full_(1) || (r.invite_id === undefined ? own >= PERSON_MAX_DEVICES : !owner && others >= MAX_UNCONFIRMED)) return "LIMIT"; // the owner is trusted to know
        if (r.invite_id === undefined) { if (p.person !== r.person) return "ROLE_FORBIDDEN"; }
        else {
          const bad = leads ? this.newComputerFor_(r.person, admin) : "ROLE_FORBIDDEN";
          if (bad) return bad;
          const no = this.invite_(h, r.invite_id, r.join_proof!, { person: r.person, devices: [r.new_device] }, (i) => i.for === r.person);
          if (no) return no;
        }
        return r.wraps.every((w) => w.to === r.new_device.device) ? null : "BAD_RECIPIENT";
      }
      case "device_confirm": {
        const pid = this.deviceOwner.get(r.device_id);
        if (pid === undefined) return "UNKNOWN_DEVICE";
        if (!this.deviceHere(r.device_id)) return "REMOVED_PRINCIPAL";
        if (pid !== r.person || r.device === r.device_id) return "ROLE_FORBIDDEN";
        if (!this.acts(r.device_id) && (r.scope === undefined || r.scope === "team") && this.placesOf_(pid) >= PERSON_MAX_DEVICES) return "LIMIT";
        if (r.scope === undefined) return p.person === pid && !this.unconfirmed.has(r.device) ? null : "ROLE_FORBIDDEN";
        if (r.scope !== "team") return scope!.members.has(pid) ? null : "ROLE_FORBIDDEN"; // whoever is in there can read it anyway
        return p.person === pid || owner ? null : "ROLE_FORBIDDEN"; // no one else: whoever let it in could invite someone just for that yes
      }
      case "device_retire": {
        const pid = this.deviceOwner.get(r.old_device);
        if (pid === undefined) return "UNKNOWN_DEVICE";
        const ofOwner = pid === this.owner;
        if ((r.assigns !== undefined) !== ofOwner || this.takesKeeper_([r.old_device, ...this.takenAlong(r.old_device, r.stay)])) return "ROLE_FORBIDDEN";
        return p.person === pid || owner || (admin && !ofOwner && !this.isRecoveryPerson(pid)) ? null : "ROLE_FORBIDDEN";
      }
      case "member_remove": {
        if (!this.people.has(r.person) && !this.gonePeople.has(r.person)) return "UNKNOWN_DEVICE";
        if (r.person === this.owner || !leads) return "ROLE_FORBIDDEN";
        if (this.takesKeeper_([...(this.people.get(r.person)?.devices.keys() ?? []), ...this.goesWith(r.person, r.stay, owner)])) return "ROLE_FORBIDDEN";
        if (r.drop?.some((d) => d.sign_pub === this.ownerKey)) return "ROLE_FORBIDDEN";
        if (admin && (r.person === p.person || this.isRecoveryPerson(r.person) || r.drop?.length)) return "ROLE_FORBIDDEN";
        // Else a trusted person who is an admin could clear away the others and then take the company alone (5.5).
        if (admin && this.isRecoveryPerson(p.person) && (this.people.get(r.person) ?? this.gonePeople.get(r.person)!.was).role === "admin") return "ROLE_FORBIDDEN";
        return this.dropsAll_(r.person, r.drop) ? null : "ROLE_FORBIDDEN";
      }
      case "member_leave":
        return !owner && this.people.has(p.person) && !this.takesKeeper_(p.devices.keys()) && this.dropsAll_(p.person, r.drop) && (r.drop ?? []).every((d) => this.recovery.get(d.sign_pub)?.person === p.person) ? null : "ROLE_FORBIDDEN";
      case "role_set":
        if (!owner || r.person === this.owner) return "ROLE_FORBIDDEN";
        return this.people.has(r.person) ? null : this.gonePeople.has(r.person) ? "REMOVED_PRINCIPAL" : "UNKNOWN_DEVICE";
      case "scope_create": {
        if (scope || !r.members.includes(p.person)) return "ROLE_FORBIDDEN";
        const kept = !this.deviceHere(r.device) ? p.person : undefined;
        for (const m of r.members) if (m !== kept && !this.people.has(m) && !this.gonePeople.has(m)) return "UNKNOWN_DEVICE";
        // Someone who has gone meanwhile is left out, and the scope needs a new key.
        return r.wraps.every((w) => { const o = this.deviceOwner.get(w.to); return o !== undefined && r.members.includes(o) && (o === kept || !this.deviceHere(w.to) || this.confirmed(w.to, h.scope)); }) ? null : "BAD_RECIPIENT";
      }
      case "scope_add":
        if (scope!.kind === "chat" || h.scope === "team" || !(leads || scope!.creator === p.person)) return "ROLE_FORBIDDEN";
        if (!this.people.has(r.person)) return this.gonePeople.has(r.person) ? "REMOVED_PRINCIPAL" : "UNKNOWN_DEVICE";
        return r.wraps.every((w) => this.deviceHere(w.to) && this.deviceOwner.get(w.to) === r.person && this.confirmed(w.to, h.scope)) ? null : "BAD_RECIPIENT";
      case "scope_remove":
        if (scope!.kind === "chat" || h.scope === "team" || r.person === p.person || !(leads || scope!.creator === p.person)) return "ROLE_FORBIDDEN";
        return this.wasIn_(scope!, r.person) ? null : "NEEDS_RECORD";
      case "scope_leave": return h.scope !== "team" && r.person === p.person && scope!.members.has(p.person) ? null : "ROLE_FORBIDDEN";
      case "rekey": return this.keyFits_(scope!, r.rekey) ?? (this.keyIsClean(h.scope, r.rekey, undefined, away) ? null : "BAD_RECIPIENT");
      case "key_grant": return r.wraps.every((w) => this.reach_(h.scope, w.to)) ? null : "BAD_RECIPIENT";
      case "doc_create": return this.docs.has(r.doc) ? "ROLE_FORBIDDEN" : null;
      case "acl_set": {
        const doc = this.docs.get(r.doc);
        if (!doc) return "NEEDS_RECORD";
        return doc.scope === r.scope && scope!.kind !== "chat" && (leads || doc.creator === p.person) ? null : "ROLE_FORBIDDEN";
      }
      case "standby_set": return !owner ? "ROLE_FORBIDDEN" : this.deviceHere(r.standby) ? (this.acts(r.standby) ? null : "ROLE_FORBIDDEN") : this.deviceOwner.has(r.standby) ? "REMOVED_PRINCIPAL" : "UNKNOWN_DEVICE";
      case "owner_claim": {
        const bad = this.claimIds.has(r.claim_id) || this.recovery.has(r.rescue.sign_pub) || this.dropped.has(r.rescue.sign_pub) /* a key that was one before never becomes the owner's again, as in rescue_replace */ ? "ROLE_FORBIDDEN" : this.claimStands_(r, p.person);
        if (bad) return bad;
        if (this.waitsForHidden_()) return "NEEDS_RECORD";
        const trusted = this.recovery.get(r.trusted)!.person;
        // Alone only where the owner knew the team without another admin; one who was removed since then still counts.
        if (!this.given(r) && p.person === trusted && [...this.adminsSince].some((a) => a !== trusted)) return "ROLE_FORBIDDEN";
        const at = this.orders.get(r.at.id);
        if (r.at.n <= this.lastNo || !at || r.at.n < at[0] || r.at.n > at[1]) return "ROLE_FORBIDDEN"; // the trusted person's yes must be newer than the owner's last no
        return this.claimSaid_(r, p.person) && recoveryAccepted({ team: this.id, person: r.new_owner, ...r.rescue }, r.rescue.accept) ? null : "ROLE_FORBIDDEN";
      }
      case "owner_stop": return owner ? null : "ROLE_FORBIDDEN";
      case "claim_seen": {
        const c = this.claims.get(r.claim);
        if (!c || this.waitsForHidden_()) return "NEEDS_RECORD";
        return c.dead || this.stopped.has(r.claim) ? "ROLE_FORBIDDEN" : null; // whether it counts: see `witnesses`
      }
      case "owner_change": {
        const c = this.claims.get(r.claim);
        if (!c || this.waitsForHidden_()) return "NEEDS_RECORD";
        if (r.device !== this.keeper || c.dead || this.stopped.has(r.claim)) return "ROLE_FORBIDDEN";
        const said = this.witnesses(r.claim), now = this.named.get(this.term);
        if (said.have.length < said.need) return "NEEDS_RECORD";
        // The old owner's assigns end with the change, so the term has to rest on one it names, or on somebody else's. Another one that says the same later changes nothing.
        if (now && !now.all.some((a) => a.rank === 2 || r.assigns.includes(a.id))) return "ROLE_FORBIDDEN";
        return r.assigns.every((id) => (this.ownAssigns.get(id) ?? Infinity) < c.n) ? this.claimStands_(c.claim, c.by) : "ROLE_FORBIDDEN";
      }
    }
  }
  /** Computers of this person that count towards the most they may have. */
  private placesOf_(p: PersonId): number { return [...(this.people.get(p)?.devices.keys() ?? [])].filter((d) => this.acts(d)).length; }
  private full_(more: number): boolean { let n = more; for (const p of this.people.values()) n += p.devices.size; return n > TEAM_MAX_DEVICES; }
  /**
   * Who has said that the notice was up for its time, and how many are needed (CONTRACT 5.5.4): more than half of those asked. Asked are
   * the members at the claim's number who still are, without those it is about, and without people these two let in behind the owner's back.
   * Whoever these two, or someone they let in, removed since the owner's last word counts as asked and will never have seen it.
   */
  witnesses(claim: Rid): { have: PersonId[]; need: number } {
    const c = this.claims.get(claim)!; if (this.given(c.claim)) return { have: [], need: 0 }; const out = [this.owner, this.recovery.get(c.claim.trusted)?.person, c.by, c.claim.new_owner];
    const all = [...c.asked].filter((p) => this.people.has(p) && !out.includes(p)), known = all.filter((p) => !c.late.has(p)), may = known.length ? known : all;
    const theirs = new Set([c.by, this.recovery.get(c.claim.trusted)?.person ?? ""]);
    for (const p of theirs) for (const [q, letIn] of this.addedPerson) if (letIn.has(p)) theirs.add(q); // a set grows while it is walked
    const asked = may.length + [...this.removedSince].filter(([p, by]) => !out.includes(p) && [...by].some((x) => theirs.has(x))).length;
    return { have: may.filter((p) => c.seen.has(p)), need: asked ? Math.max(Math.floor(asked / 2) + 1, Math.min(NOTICE_WITNESSES, asked)) : 0 };
  }
  /** Something the owner signed, or that says who was in and who was an admin, once had a number and has none now: nothing about a new owner is judged before it has. */
  private waitsForHidden_(): boolean {
    for (const h of this.hidden.values()) {
      const r = h.rec;
      if (r.type === "change") { if (this.isOwners(r.device) && this.deviceHere(r.device) && this.row(h, r) !== "EQUIVOCATION") return true; }
      else if (r.type === "claim_seen" || r.type === "owner_claim" || r.type === "owner_change") { if (this.isOwners(r.device) && this.deviceHere(r.device)) return true; }
      else if (r.type !== "order" && r.type !== "team_genesis" && (this.signedByOwner(h) || r.type === "member_add" || r.type === "role_set") && this.judge(h) !== "NOT_MEMBER") return true;
    }
    return false;
  }
  /** The key's own chain: one record per turn. A record for a turn that is taken has lost it. */
  private judgeTurn_(r: OwnerReturn | RescueReplace): Judged {
    if (r.turn <= this.turn) return this.lostTurn_(r) ? "REMOVED_PRINCIPAL" : "ROLE_FORBIDDEN";
    if (r.turn > this.turn + 1) return "NEEDS_RECORD";
    if (r.recovery !== this.ownerKey) return "ROLE_FORBIDDEN";
    if (r.type === "rescue_replace") {
      if (this.recovery.has(r.next.sign_pub) || this.dropped.has(r.next.sign_pub)) return "REMOVED_PRINCIPAL";
      if (!recoveryAccepted({ team: this.id, person: this.owner, ...r.next }, r.next.accept)) return "ROLE_FORBIDDEN";
      return r.recovery_wraps.every((w) => w.to === r.next.sign_pub) ? null : "BAD_RECIPIENT";
    }
    if (r.person !== this.owner || r.retire.some((x) => (this.deviceOwner.get(x.old_device) ?? this.owner) !== this.owner)) return "ROLE_FORBIDDEN";
    if (this.goneDevices.has(r.device)) return "REMOVED_PRINCIPAL";
    if (this.deviceOwner.has(r.device)) return "ROLE_FORBIDDEN";
    return r.wraps.every((w) => w.to === r.device) ? null : "BAD_RECIPIENT";
  }
  /** Signed with a key that was the owner's own, in the owner's name, for a computer the team did not know: a return that came too late. */
  private lostTurn_(r: OwnerReturn | RescueReplace): boolean {
    return this.ownKeys.has(r.recovery) && (r.type === "rescue_replace" || (r.person === this.owner && !this.deviceOwner.has(r.device)));
  }
  /**
   * CONTRACT 5.6: a refused record changes nothing, except this one. A return that lost its turn makes its computer known as one that is
   * out, so that its writings are refused instead of waiting for ever. It takes nothing from anyone, not even a later proper invitation.
   */
  refused(h: Held): void {
    const r = h.rec;
    if (r.type === "owner_return" && r.turn <= this.turn && this.lostTurn_(r) && !this.lost.has(r.device)) this.lost.set(r.device, { person: r.person, mark: newMark() });
  }
  /** Signed by the owner's own rescue key, so by the owner herself: she hands the team over, and nobody has to be warned of her (5.5, last point). */
  given(c: OwnerClaim): boolean { return c.trusted === this.ownerKey; }
  private claimSaid_(r: OwnerClaim, admin: PersonId): boolean {
    return claimSigned({ team: this.id, claim_id: r.claim_id, at: r.at , new_owner: r.new_owner, rescue: r.rescue, admin }, r.trusted_sig, r.trusted);
  }
  /** Are the two people of a claim still what they were? */
  private claimStands_(c: OwnerClaim, by: PersonId): Judged {
    if (this.given(c)) return by === this.owner && this.people.has(c.new_owner) && c.new_owner !== this.owner ? null : "ROLE_FORBIDDEN";
    const trusted = this.recovery.get(c.trusted)?.person;
    if (trusted === undefined || trusted === this.owner || !this.people.has(trusted) || !this.people.has(by)) return "ROLE_FORBIDDEN";
    if (by !== trusted && this.people.get(by)!.role !== "admin") return "ROLE_FORBIDDEN";
    return this.people.has(c.new_owner) && c.new_owner !== this.owner ? null : "ROLE_FORBIDDEN";
  }
  /** A recovery person's right must end with them, or they could still move the keeper. */
  private dropsAll_(person: PersonId, drop: RecoveryDrop[] = []): boolean {
    return [...this.recovery].every(([key, k]) => k.person !== person || drop.some((d) => d.sign_pub === key));
  }
  private wasIn_(s: Scope, p: PersonId): boolean { return s.members.has(p) || s.left.has(p) || [...s.departed.keys()].some((d) => this.deviceOwner.get(d) === p); }
  /** An admin may bring a new computer only for an ordinary member; else they could become the owner. */
  private newComputerFor_(person: PersonId, admin: boolean): Judged {
    const p = this.people.get(person);
    if (!p) return this.gonePeople.has(person) ? "REMOVED_PRINCIPAL" : "UNKNOWN_DEVICE";
    return admin && p.role !== "member" ? "ROLE_FORBIDDEN" : null;
  }
  private invite_(h: Held, id: InviteId, proof: string, body: { person: PersonId; devices: [NewDevice] }, fits: (i: { role: string; for?: PersonId }) => boolean): Judged {
    const i = this.invites.get(id);
    if (!i) return "NEEDS_RECORD";
    if (i.used || this.revoked.has(id) || !fits(i)) return "INVITE_INVALID";
    h.proof ??= joinProven({ team: this.id, invite_id: id, ...body }, proof, i.pub);
    return h.proof ? null : "INVITE_INVALID";
  }
  /** Whether this record only takes something away, so it works before it has a number (CONTRACT 5). */
  tightens(r: AnyRecord): boolean {
    if (r.type === "acl_set") { const d = this.docs.get(r.doc); return !!d && onlyLowers(d.acls.at(-1)!.acl, r.acl); }
    if (r.type === "role_set") return r.role === "member" && this.people.get(r.person)?.role === "admin";
    return ["device_retire", "member_remove", "member_leave", "scope_remove", "scope_leave", "invite_revoke", "owner_return", "rescue_replace", "owner_stop"].includes(r.type);
  }

  /** 0 the owner's own key, 1 the owner's computer, 2 the trusted person's key: the order of CONTRACT 6.3. */
  assignRank(id: Rid, r: KeeperAssign): 0 | 1 | 2 | RefusalCode {
    if (r.recovery !== undefined) {
      const own = this.ownKeys.has(r.recovery);
      if (!own && !this.trustedKeys.has(r.recovery)) return "NEEDS_RECORD";
      const stop = this.dropped.get(r.recovery);
      return !stop || stop.has(id) ? (own ? 0 : 2) : "ROLE_FORBIDDEN";
    }
    const pid = this.deviceOwner.get(r.device);
    if (pid === undefined) return this.lost.has(r.device) ? "ROLE_FORBIDDEN" : "UNKNOWN_DEVICE";
    if ((pid !== this.owner && !this.ownerEnds.has(r.device)) || !this.acts(r.device)) return "ROLE_FORBIDDEN";
    const stop = this.ownerEnds.get(r.device);
    return r.term > (this.ownerFrom.get(r.device) ?? 0) && (!stop || stop.has(id)) ? 1 : "ROLE_FORBIDDEN";
  }

  /** Had this key, or this computer, ever the right to name a keeper? */
  gave(r: KeeperAssign): boolean { return r.recovery !== undefined ? this.ownKeys.has(r.recovery) || this.trustedKeys.has(r.recovery) : this.isOwners(r.device) || this.ownerEnds.has(r.device); }
  /**
   * A change of the owner that has its number elsewhere is in force from here on: the new owner is in, with the rescue key and the computers
   * they had then, and the old keys are over. Everything else that was numbered there waits for its new number, and is judged as it was then.
   */
  carry({ place, change, from, before }: { place: { n: number; id: Rid }; change: Rid; from: Team; before: ReadonlySet<Rid> }): void {
    if (this.changes.some((c) => c.change === change)) return;
    const next = from.people.get(from.owner)!, old = this.people.get(this.owner), was = this.people.get(from.owner);
    if (old) { old.role = "member"; this.earlier = new Map(this.earlier).set(old.person, before); }
    this.people.set(from.owner, { ...next, role: "owner", devices: new Map([...(was?.devices ?? []), ...next.devices]) });
    for (const d of next.devices.keys()) { this.deviceOwner.set(d, from.owner); this.goneDevices.delete(d); const at = from.ownerFrom.get(d); if (at !== undefined) this.ownerFrom.set(d, at); }
    this.scope_("team")!.members.add(from.owner);
    for (const [d, a] of from.ownerEnds) if (from.deviceOwner.get(d) !== from.owner) this.ownerEnds.set(d, both(this.ownerEnds.get(d), [...a]));
    for (const [k, a] of from.dropped) { this.recovery.delete(k); this.dropped.set(k, both(this.dropped.get(k), [...a])); }
    for (const k of from.ownKeys) this.ownKeys.add(k);
    this.recovery.set(from.ownerKey, from.recovery.get(from.ownerKey)!);
    this.owner = from.owner; this.ownerKey = from.ownerKey; this.turn = 0;
    for (const c of from.claims.values()) if (c.dead) { const mine = [...this.claims].find(([, x]) => x.claim.claim_id === c.claim.claim_id)?.[1]; if (mine) mine.dead = true; }
    this.changes.push({ ...place, change });
  }

  /** The owner has seen the team as it is: whoever is an admin now is the start of the count. */
  /** `control`: a record a person of theirs decided on; what LiOS signs by itself is no word of the owner (5.5.4). */
  ownerSaw(control = true): void { if (control) { this.sinceOwner.clear(); this.removedSince.clear(); } this.adminsSince = new Set([...this.people.values()].filter((p) => p.role === "admin").map((p) => p.person)); }
  apply(h: Held): void {
    const r = h.rec as ControlRecord, by = (this.deviceOwner.get(r.device) ?? this.lost.get(r.device)?.person)!;
    const scope = this.scopes.get(h.scope)!; // to read; what changes it takes its own
    if (r.type === "member_add" || r.type === "device_add" || r.type === "scope_add" || r.type === "owner_return" || (r.type === "key_grant" && r.kid === scope.kid)) { const { holders } = this.scope_(h.scope)!; for (const w of r.wraps) holders.add(w.to); }
    switch (r.type) {
      case "recovery_set":
        for (const a of r.add) { this.recovery.set(a.sign_pub, { person: a.person, box_pub: a.box_pub }); this.trustedKeys.add(a.sign_pub); }
        return this.drop_(r.drop);
      case "invite": this.invites.set(r.invite_id, { role: r.role, pub: r.invite_pub, for: r.for, by, used: false }); return;
      case "invite_revoke": this.revoked.add(r.invite_id); return;
      case "member_add": this.invited_(r.invite_id).used = true; if (r.role === "admin") this.adminsSince.add(r.person); { const letIn = new Set([by, this.invites.get(r.invite_id)!.by]); this.addedPerson.set(r.person, letIn); this.sinceOwner.set(r.person, letIn); } return this.join_({ person: r.person, name: r.name, role: r.role, devices: new Map() }, r.devices);
      case "device_add":
        if (r.invite_id !== undefined) {
          const i = this.invited_(r.invite_id); i.used = true;
          this.unconfirmed.set(r.new_device.device, { scopes: new Set() }); this.letIn.set(r.new_device.device, new Set([by, i.by]));
        } else {
          const u = this.unconfirmed.get(r.device); // what an unconfirmed computer adds is no better than itself
          if (u) this.unconfirmed.set(r.new_device.device, { scopes: new Set(u.scopes) });
        }
        this.addedBy.set(r.new_device.device, r.device);
        return this.join_(this.people.get(r.person)!, [r.new_device]);
      case "device_confirm": {
        const u = this.unconfirmed.get(r.device_id);
        if (r.scope === undefined) this.unconfirmed.delete(r.device_id); else u?.scopes.add(r.scope);
        if (by === this.deviceOwner.get(r.device_id)) this.letIn.delete(r.device_id); // their own now: it does not go when whoever let it in goes
        return;
      }
      case "device_retire":
        for (const d of this.takenAlong(r.old_device, r.stay)) this.retire_(d, this.deviceOwner.get(d)!, { upto: {}, ...(this.deviceOwner.get(d) === this.owner ? { assigns: [] } : {}) });
        return this.retire_(r.old_device, this.deviceOwner.get(r.old_device)!, r);
      case "owner_return": {
        for (const d of this.goesWith(this.owner, r.stay, true)) this.retire_(d, this.deviceOwner.get(d)!, { upto: {} });
        for (const x of r.retire) this.retire_(x.old_device, this.owner, x);
        // One the owner did not know of may be the thief's.
        for (const d of [...this.people.get(this.owner)!.devices.keys()]) this.retire_(d, this.owner, { upto: {}, assigns: [] });
        this.turn = r.turn; this.lost.delete(r.device);
        this.join_(this.people.get(this.owner)!, [r.new_device]);
        return this.newKey_("team", r.rekey, r.device);
      }
      case "rescue_replace":
        this.drop_([{ sign_pub: r.recovery, assigns: r.assigns }]);
        this.recovery.set(r.next.sign_pub, { person: this.owner, box_pub: r.next.box_pub });
        this.ownerKey = r.next.sign_pub; this.ownKeys.add(this.ownerKey); this.turn = r.turn;
        return;
      case "owner_claim": this.claimIds.add(r.claim_id); this.claims.set(h.id, { by, claim: r, dead: false, n: this.at, seen: new Set(), asked: new Set(this.people.keys()),
        late: new Set([...this.sinceOwner].filter(([, letIn]) => letIn.has(by) || letIn.has(this.recovery.get(r.trusted)!.person)).map(([p]) => p)) }); return;
      case "claim_seen": this.claims.get(r.claim)!.seen.add(by); return;
      case "owner_stop": this.stopped.add(r.claim); this.lastNo = this.at; return;
      case "owner_change": {
        const { claim } = this.claims.get(r.claim)!, old = this.people.get(this.owner)!, next = this.people.get(claim.new_owner)!;
        this.drop_([{ sign_pub: this.ownerKey, assigns: r.assigns }]);
        // Every computer the old owner ever had, also one that is gone.
        for (const [d, p] of this.deviceOwner) if (p === old.person) this.ownerEnds.set(d, both(this.ownerEnds.get(d), r.assigns));
        for (const d of next.devices.keys()) this.ownerFrom.set(d, this.term);
        old.role = "member"; next.role = "owner";
        this.recovery.set(claim.rescue.sign_pub, { person: next.person, box_pub: claim.rescue.box_pub });
        this.owner = next.person; this.ownerKey = claim.rescue.sign_pub; this.ownKeys.add(this.ownerKey); this.turn = 0;
        for (const c of this.claims.values()) c.dead = true;
        this.changes.push({ n: this.at, id: this.order, change: h.id });
        this.lastNo = this.at; this.ownerSaw();
        return;
      }
      case "member_remove":
        for (const d of this.goesWith(r.person, r.stay, this.isOwners(r.device))) this.retire_(d, this.deviceOwner.get(d)!, { upto: {}, ...(this.deviceOwner.get(d) === this.owner ? { assigns: [] } : {}) });
        this.removedSince.set(r.person, (this.removedSince.get(r.person) ?? new Set()).add(by));
        this.leave_(r.person, r); return this.newKey_(h.scope, r.rekey, r.device, r.drop);
      case "member_leave": {
        // Main computers they named stay, whatever the list says: whoever goes takes nothing back (6.3).
        const drop = r.drop?.map((d) => ({ ...d, assigns: [...new Set([...d.assigns, ...[...this.named.values()].filter((a) => a.key === d.sign_pub).map((a) => a.id)])] }));
        this.leave_(by, { ...r, ...(drop ? { drop } : {}) }); this.adminsSince.delete(by); return;
      }
      case "role_set": this.people.get(r.person)!.role = r.role; if (r.role === "admin") this.adminsSince.add(r.person); return;
      case "scope_create": {
        const s: Scope = { kind: r.skind, creator: by, members: new Set(r.members.filter((m) => this.people.has(m))), left: new Map(), departed: new Map(), epoch: 1, kid: r.kid, needsKey: r.members.some((m) => !this.people.has(m)), keys: [r.kid], keyBy: r.device, holders: new Set(r.wraps.map((w) => w.to)) };
        this.scopes.set(r.scope, s);
        for (const w of r.wraps) if (!this.deviceHere(w.to)) { s.departed.set(w.to, { by: null }); s.needsKey = true; }
        if (!this.deviceHere(r.device)) { s.departed.set(r.device, { by: null }); s.needsKey = true; }
        return;
      }
      case "scope_add": { const s = this.scope_(h.scope)!; s.members.add(r.person); s.left.delete(r.person); return; }
      case "scope_remove": case "scope_leave": {
        const mine = this.scope_(h.scope)!; mine.members.delete(r.person);
        const m = mine.left.get(r.person);
        if (m) extend(m, r.upto, r.keep); else mine.left.set(r.person, newMark(r.upto, r.keep));
        for (const [d, s] of mine.departed) if (!s.by && this.deviceOwner.get(d) === r.person) s.by = newMark(r.upto, r.keep);
        if (r.type === "scope_leave") mine.needsKey = true; else this.newKey_(h.scope, r.rekey, r.device);
        return;
      }
      case "rekey": {
        const mine = this.scope_(h.scope)!;
        this.newKey_(h.scope, r.rekey, r.device);
        // Each one adds what its signer held of those who have gone, as removals add up (5.1).
        for (const s of mine.departed.values()) if (s.by) extend(s.by, r.upto, r.keep); else s.by = newMark(r.upto, r.keep);
        if (h.scope !== "team") for (const m of mine.left.values()) extend(m, r.upto, r.keep);
        return;
      }
      case "doc_create": this.docs.set(r.doc, { dkind: r.dkind, scope: r.scope, creator: by, acls: [{ acl: r.acl, upto: {} }] }); return;
      case "acl_set": this.doc_(r.doc)!.acls.push({ acl: r.acl, upto: r.upto }); return;
      case "standby_set": this.standby = r.standby; return;
      case "keeper_assign": if (this.signedByOwner(h)) this.ownAssigns.set(h.id, this.at); return;
      case "key_grant": case "term_start": return;
    }
  }
  private leave_(person: PersonId, r: { upto: Upto; keep?: Rid[]; drop?: RecoveryDrop[] }): void {
    const g = this.gonePeople.get(person), was = this.people.get(person);
    if (g) extend(g.mark, r.upto, r.keep);
    else {
      this.gonePeople.set(person, { mark: newMark(r.upto, r.keep), was: was! });
      this.depart_(person, [...was!.devices.keys()]);
      for (const [id, s] of this.scopes) if (s.members.has(person)) this.scope_(id)!.members.delete(person);
      this.people.delete(person);
    }
    this.drop_(r.drop ?? []);
  }
  private retire_(d: DeviceId, person: PersonId, r: { upto: Upto; keep?: Rid[]; assigns?: Rid[] }): void {
    const m = this.goneDevices.get(d) ?? this.lost.get(d)?.mark;
    if (m) extend(m, r.upto, r.keep);
    this.goneDevices.set(d, m ?? newMark(r.upto, r.keep));
    if (r.assigns) this.ownerEnds.set(d, both(this.ownerEnds.get(d), r.assigns));
    this.people.get(person)?.devices.delete(d);
    if (!m) this.depart_(person, [d]);
  }
  private drop_(drops: RecoveryDrop[]): void {
    for (const d of drops) { this.recovery.delete(d.sign_pub); this.dropped.set(d.sign_pub, both(this.dropped.get(d.sign_pub), d.assigns)); }
    if (drops.length) this.scope_("team")!.needsKey = true; // that key opened the current one
  }
  private newKey_(scope: ScopeId, k: Rekey, by: DeviceId, drop?: RecoveryDrop[]): void {
    const s = this.scope_(scope)!;
    if (this.keyFits_(s, k) === null && this.keyIsClean(scope, k, drop)) { s.keys.push(k.kid); s.keyBy = by; s.epoch = k.epoch; s.kid = k.kid; s.needsKey = false; s.holders = new Set(k.wraps.map((w) => w.to)); }
    else s.needsKey = true;
  }
  /** Computers that leave the team keep every key they had: each of their scopes needs a new one and its own word on their last changes. */
  private depart_(person: PersonId, devices: DeviceId[]): void {
    for (const [id, was] of this.scopes) {
      if (!was.members.has(person)) continue;
      const s = this.scope_(id)!;
      s.needsKey = true;
      if (id !== "team") for (const d of devices) if (!s.departed.has(d)) s.departed.set(d, { by: null });
    }
    if (this.standby && devices.includes(this.standby)) this.standby = undefined;
  }

  // ---- changes ----
  /** Where a change stands in its computer's own row. null: it is the next one. */
  row(h: Held, c: Change): Judged {
    const head = this.heads.get(place(c.scope, c.device));
    if (c.dseq <= (head?.dseq ?? 0)) return "EQUIVOCATION";
    if (c.dseq > (head?.dseq ?? 0) + 1) return "SEQ_GAP";
    return c.dprev === (head?.id ?? c.team) ? null : "EQUIVOCATION";
  }
  /** Access at this moment, as if the departures in `claims` had not happened; those are settled by `covered`. */
  access(c: Change, h: Held, chains: Chains, lowering: AclSet[] = []): { code: Judged; claims: Claims } {
    const claims: Claims = { marks: [] }, no = (code: Judged) => ({ code, claims });
    const pid = this.deviceOwner.get(c.device) ?? this.lost.get(c.device)?.person, nobody = !this.deviceOwner.has(c.device);
    if (pid === undefined) return no("UNKNOWN_DEVICE");
    if (pid !== c.author) return no("ROLE_FORBIDDEN");
    if (!this.acts(c.device) && !ONLY_ADDING.includes(c.kind)) return no("NO_ACCESS");
    const scope = c.scope === "team" ? this.scopes.get(c.scope) : this.scope_(c.scope); // what a claim holds is what later records of this walk add to
    if (!scope) return no("NEEDS_RECORD");
    if (c.scope === "team") {
      const gone = this.gonePeople.get(pid)?.mark, off = this.goneDevices.get(c.device);
      if (gone) claims.marks.push(gone);
      if (off) claims.marks.push(off); else if (nobody) claims.marks.push(this.lost.get(c.device)!.mark);
    } else {
      const left = scope.left.get(pid), departed = scope.departed.get(c.device);
      if (!scope.members.has(pid) && !left && !departed) return no("NO_ACCESS");
      if (left && !scope.members.has(pid)) claims.marks.push(left);
      if (nobody) return no("NOT_MEMBER");
      if (!this.confirmed(c.device, c.scope)) return no("NO_ACCESS");
      if (departed) claims.settled = departed;
      else if (!this.deviceHere(c.device) && !left) claims.marks.push(newMark()); // it was gone before its person came in here
    }
    const doc = this.doc_(c.doc);
    if (!doc) return no("NEEDS_RECORD");
    if (doc.scope !== c.scope) return no("NO_ACCESS");
    claims.list = { doc, at: doc.acls.length };
    return no(this.mayWrite(claims.list, h, c, chains, lowering));
  }
  /**
   * May this person write that, by the list as it was after its first `at` versions? A version that lowers them does not touch what it, or
   * any later version of the list, names: so a list that named nothing can be put right (5.1). Hence the question is asked again at the end.
   */
  mayWrite({ doc, at }: NonNullable<Claims["list"]>, h: Held, c: Change, chains: Chains, lowering: AclSet[] = []): Judged {
    const need = LEVEL_RANK[neededLevel(c)], enough = (acl: Acl) => levelIn(acl, c.author) >= need;
    const held = (uptos: Upto[]): boolean | "checking" => { const all = uptos.map((u) => chains.covers(u, h, c)); return all.includes("yes") ? true : all.includes("unknown") ? "checking" : false; };
    let open = false;
    const early = lowering.map((l) => l.upto), through = (uptos: Upto[]): boolean => { const k = held(uptos); if (k === "checking") open = true; return k !== false; };
    for (const l of lowering) if (!enough(l.acl) && !through(early)) return "NO_ACCESS";
    for (let k = at - 1; !enough(doc.acls[k]!.acl); k--) if (k === 0 || !through([...doc.acls.slice(k).map((v) => v.upto), ...early])) return "NO_ACCESS";
    return open ? "checking" : null;
  }
}

/** CONTRACT 5.1: every departure must cover the change, each by any of its records. */
export function covered(claims: Claims, h: Held, c: Change, chains: Chains): Judged {
  let open = false;
  const by = (m: Mark) => {
    const held = m.uptos.map((u) => chains.covers(u, h, c));
    if (held.includes("yes")) return true;
    if (held.includes("unknown")) { open = true; return true; }
    return false;
  };
  if (claims.settled && !claims.settled.by) open = true;
  else if (claims.settled && !by(claims.settled.by!)) return "NOT_MEMBER";
  return claims.marks.every(by) ? (open ? "checking" : null) : "NOT_MEMBER";
}
