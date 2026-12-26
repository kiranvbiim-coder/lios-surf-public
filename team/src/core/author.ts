// What one computer signs besides changes: people, scopes, documents, keys, the keeper (CONTRACT 5 and 6).
// Everything is judged before it is signed, so a mistake shows here and not on everyone's screen.
import {
  KEEP_MAX, type Acl, type AnyRecord, type B64, type Change, type ControlRecord, type DeviceId, type DeviceKeys, type DocKind, type NewDevice, type Head, type KeeperAssign, type OwnerReturn,
  type PersonId, type RecoveryDrop, type Rekey, type Rid, type ScopeId, type Upto,
} from "../contract.ts";
import { deviceIsHere, goneEarly, mayReceive } from "./evaluate.ts";
import type { RecordSet } from "./held.ts";
import { LACKS_MAX } from "./messages.ts";
import { mayWriteName } from "./names.ts";
import type { At, KeyRing, ScopeKey } from "./keys.ts";
import { carried } from "./keys.ts";
import { acceptRecovery, docIdOf, scopeIdOf, newDevice, randomId, sign, signClaim, signTrusted, type SignKeys, type Held, type Identity, type Unsigned } from "./records.ts";
import { place } from "./state.ts";

type Body<T extends AnyRecord["type"]> = Omit<Extract<AnyRecord, { type: T }>, "v" | "type" | "team" | "device" | "last" | "sig">;
export class NotAllowed extends Error { override name = "NotAllowed"; constructor(readonly code: string, what: string) { super(`${what}: ${code}`); } }

export class Author {
  /** Ids of the keys this machine used before (5.4). */
  myOld: ReadonlySet<DeviceId> = new Set();
  /** Set while this disk is an old one or another machine's: nothing is signed (5.4). */
  held: () => boolean = () => false;
  constructor(readonly set: RecordSet, readonly ring: KeyRing, public me: Identity) {}
  get #now() { return this.set.now.now; }
  get person(): PersonId { const t = this.#now.deviceOwner; for (const d of [this.me.id, ...this.myOld]) { const p = t.get(d); if (p !== undefined) return p; } return this.me.id; } // an old disk may know only the earlier keys

  /** Signs with this computer, or with a recovery key where the contract says so. */
  make<T extends ControlRecord["type"]>(type: T, body: Body<T>, key: Identity = this.me): Held {
    // Between two sides nothing is signed: no key, no invitation, no new chat. It would be a word for one of them (6.3).
    if (this.held()) throw new NotAllowed("PUT_BACK", type);
    if (this.set.now.terms.sides?.waits) throw new NotAllowed("TWO_SIDES", type);
    const h = sign({ v: 1, type, team: this.set.team, device: this.me.id, last: this.set.now.terms.head.id, ...body } as unknown as Unsigned, key), code = this.#now.judge(h, goneEarly(this.#now, this.set.now.early, h.scope));
    if (code && code !== "NEEDS_RECORD" && code !== "checking") throw new NotAllowed(code, type);
    return h;
  }

  // ---- what this computer has of someone ----
  /** The last change of each of a person's computers that is here without a hole, and still counts. */
  upto(person: PersonId, scope: ScopeId, only?: DeviceId): Upto {
    const e = this.set.now, row: Record<DeviceId, Head> = {};
    for (const [device, owner] of e.now.deviceOwner) {
      if (owner !== person || (only !== undefined && device !== only)) continue;
      const versions = e.chains.rows.get(place(scope, device));
      let head: Head | undefined;
      for (let dseq = 1, prev = this.set.team; ; dseq++) {
        const all = versions?.get(dseq)?.filter((h) => (h.rec as Change).dprev === prev) ?? [];
        // Used twice: only the numbered one is certain.
        const h = all.length > 1 ? all.find((x) => e.positions.has(x.id) && e.verdicts.get(x.id)!.code !== "EQUIVOCATION") : all[0];
        if (!h || e.verdicts.get(h.id)?.code === "NOT_MEMBER") break; // typed after an earlier removal: naming it would let it in
        head = { dseq, id: h.id }; prev = h.id;
      }
      if (head) row[device] = head;
    }
    return Object.keys(row).length ? { [scope]: row } : {};
  }
  /** Their documents that have no number yet, with the scopes those need. */
  keep(person: PersonId, scope: ScopeId, only?: DeviceId): { keep?: Rid[] } {
    const e = this.set.now, ids = this.set.controls.filter((h) => {
      const r = h.rec as ControlRecord;
      if (e.positions.has(h.id) || (r.type !== "doc_create" && r.type !== "scope_create" && r.type !== "acl_set")) return false;
      if (e.now.deviceOwner.get(r.device) !== person || (only !== undefined && r.device !== only)) return false;
      return (h.scope === scope || (scope === "team" && r.type === "scope_create")) && ["now", "waiting"].includes(e.verdicts.get(h.id)!.status);
    }).map((h) => h.id);
    return ids.length ? { keep: ids.slice(0, KEEP_MAX) } : {};
  }
  /** Keeper_assigns this key or computer made that stand now: what the owner stands behind unless told otherwise. */
  assignsBy(key: { device?: DeviceId; recovery?: B64 }): Rid[] {
    const e = this.set.now;
    return this.set.controls.filter((h) => h.rec.type === "keeper_assign" && (key.recovery ? h.rec.recovery === key.recovery : !h.rec.recovery && h.rec.device === key.device) && ["now", "accepted"].includes(e.verdicts.get(h.id)!.status)).map((h) => h.id).slice(-100);
  }

  // ---- keys ----
  /** Does this record count here now? What was refused, or waits, decides nothing about keys (CONTRACT 5.6). */
  #counts(h: Held): boolean { return ["now", "accepted"].includes(this.set.now.verdicts.get(h.id)!.status); }
  /** Computers that may hold a scope's key right now, as far as anyone here knows. */
  readers(scope: ScopeId, without?: PersonId): DeviceKeys[] {
    const e = this.set.now, s = e.now.scopes.get(scope);
    return [...(s?.members ?? [])].filter((p) => p !== without && !e.early.people.has(p) && !e.early.left.has(place(scope, p)))
      .flatMap((p) => [...e.now.people.get(p)!.devices.values()]).filter((d) => !e.early.devices.has(d.device) && e.now.confirmed(d.device, scope));
  }
  /** The key to write with (CONTRACT 2). null: none is fit, someone has to make a new one, or it has not reached this computer. */
  writeKey(scope: ScopeId): ScopeKey | null {
    const e = this.set.now, s = e.now.scopes.get(scope);
    if (!s) return null;
    const may = new Set(this.readers(scope).map((d) => d.device)), given = new Map<B64, string[]>();
    const early: { epoch: number; kid: B64 }[] = [];
    for (const h of this.set.controls) if (h.scope === scope && this.#counts(h)) {
      const r = h.rec as ControlRecord, k = "rekey" in r ? r.rekey : r.type === "key_grant" ? r : null;
      if (!k) continue;
      given.set(k.kid, [...(given.get(k.kid) ?? []), ...(r.type === "owner_return" ? r.rekey.wraps : carried(h)).map((w) => w.to)]);
      if (r.type !== "key_grant" && e.verdicts.get(h.id)?.status === "now") early.push(k);
    }
    const reaches = (kid: B64) => (given.get(kid) ?? []).every((to) => may.has(to) || e.now.recovery.has(to));
    const left = s.needsKey || [...s.members].some((p) => e.early.people.has(p) || e.early.left.has(place(scope, p)) || [...e.now.people.get(p)!.devices.keys()].some((d) => e.early.devices.has(d)));
    // One that was handed to this computer and does not open is no key (CONTRACT 5, "New keys").
    const dud = (kid: B64) => !!given.get(kid)?.includes(this.me.id) && !this.ring.get(scope, kid);
    const good = early.filter((k) => reaches(k.kid) && !dud(k.kid)).sort((a, b) => b.epoch - a.epoch || (a.kid < b.kid ? -1 : 1));
    for (const k of good) { const key = this.ring.get(scope, k.kid); if (key) return { ...key, epoch: k.epoch }; }
    const key = this.ring.get(scope, s.kid);
    return good.length || left || !reaches(s.kid) || !key ? null : { ...key, epoch: s.epoch };
  }
  /** A new key for everyone who stays, with the present one locked under it. It has to fit what the numbers say, or it is void (CONTRACT 5). */
  rekeyFor(scope: ScopeId, leaving?: PersonId, stay = this.readers(scope, leaving), drop: RecoveryDrop[] = []): Rekey {
    const at: At = { team: this.set.team, scope }, s = this.#now.scopes.get(scope)!, on = s.keys.findLastIndex((kid) => this.ring.get(scope, kid)), older = this.ring.get(scope, s.keys[on] ?? "");
    if (!older) throw new NotAllowed("NO_KEY", `new key for ${scope}`);
    const key = this.ring.layer.newKey(s.epoch + 1), to = stay.map((d) => ({ id: d.device, box_pub: d.box_pub }));
    this.ring.add(at, key);
    const rescue = scope === "team" ? [...this.#now.recovery].filter(([k]) => !drop.some((d) => d.sign_pub === k)).map(([id, k]) => ({ id, box_pub: k.box_pub })) : [];
    return { epoch: key.epoch, kid: key.kid, wraps: this.ring.layer.grant(at, key, to), prev: this.ring.layer.lockPrevious(at, key, older), ...(rescue.length ? { recovery_wraps: this.ring.layer.grant(at, key, rescue) } : {}) };
  }
  /** The key a newcomer starts with: the present one, or none yet if that is no longer fit (a key_grant follows). */
  #present(scope: ScopeId, to: DeviceKeys[]) {
    const key = this.writeKey(scope);
    return key ? this.ring.layer.grant({ team: this.set.team, scope }, key, to.map((d) => ({ id: d.device, box_pub: d.box_pub }))) : [];
  }
  rekey(scope: ScopeId): Held {
    const s = this.#now.scopes.get(scope)!, waiting = [...s.departed].filter(([, x]) => !x.by).map(([d]) => d);
    const upto: Upto = {}, keep: Rid[] = [];
    for (const [d, head] of this.unnamed(scope)) upto[scope] = { ...upto[scope], [d]: head };
    // Also those whose removal has no number yet: whoever makes the key says what was held of them.
    for (const p of new Set([...waiting.map((d) => this.#now.deviceOwner.get(d)!), ...(scope === "team" ? [] : [...this.set.now.early.people.keys()].filter((x) => s.members.has(x)))])) {
      const u = this.upto(p, scope)[scope];
      if (u) upto[scope] = { ...u, ...upto[scope] };
      keep.push(...(this.keep(p, scope).keep ?? []));
    }
    return this.make("rekey", { scope, rekey: this.rekeyFor(scope), upto, ...(keep.length ? { keep: keep.slice(0, KEEP_MAX) } : {}) });
  }
  grant(scope: ScopeId, held: ScopeKey, to: DeviceKeys[]): Held {
    const on = this.#now.scopes.get(scope)?.keys.indexOf(held.kid) ?? -1, key = on < 0 ? held : { ...held, epoch: on + 1 }; // the numbers know a key's epoch, the ring guesses
    return this.make("key_grant", { scope, epoch: key.epoch, kid: key.kid, wraps: this.ring.layer.grant({ team: this.set.team, scope }, key, to.map((d) => ({ id: d.device, box_pub: d.box_pub }))) });
  }

  // ---- people and computers ----
  addMember(j: { person: PersonId; name: string; devices: [NewDevice]; invite_id: string; join_proof: B64 }): Held {
    if (!mayWriteName(j.name)) throw new NotAllowed("NAME", "member_add");
    return this.make("member_add", { person: j.person, name: j.name, devices: j.devices, invite_id: j.invite_id, join_proof: j.join_proof, role: this.#now.invites.get(j.invite_id)?.role ?? "member", wraps: this.#present("team", j.devices) });
  }
  /** One's own next computer, or with an invitation `for` someone. */
  addComputer(person: PersonId, keys: NewDevice, proof?: { invite_id: string; join_proof: B64 }): Held {
    return this.make("device_add", { person, new_device: keys, wraps: this.#present("team", [keys]), ...proof });
  }
  /** `stay`: which of the computers it added (see `Team.takenAlong`) are honest. The others go with it; the one that signs always stays. */
  retire(device: DeviceId, stay: DeviceId[] = [], assigns = this.assignsBy({ device })): Held {
    const person = this.#now.deviceOwner.get(device)!, along = this.#now.takenAlong(device), named = along.filter((d) => d === this.me.id || stay.includes(d));
    if (device === this.set.now.terms.keeper || along.some((d) => d === this.set.now.terms.keeper && !named.includes(d))) throw new NotAllowed("KEEPER", "name another main computer first");
    return this.make("device_retire", { old_device: device, ...(named.length ? { stay: named } : {}), upto: this.upto(person, "team", device), ...this.keep(person, "team", device), ...(person === this.#now.owner ? { assigns } : {}) });
  }
  /** Who this person let in: computers for others, which go with them unless named in `stay`, and people, who stay. For the screen to ask about. */
  letIn(person: PersonId): { computers: { device: DeviceId; person: PersonId }[]; people: PersonId[] } {
    const t = this.#now;
    return { computers: t.letInBy(person).map((device) => ({ device, person: t.deviceOwner.get(device)! })), people: [...t.people.keys()].filter((p) => t.addedPerson.get(p)?.has(person)) };
  }
  /**
   * Computers for OTHER people that this one computer let in: they stay when it is retired (5.1), so the screen lists them, with the place where each
   * came in and whether its own person has confirmed it since.
   */
  letInFrom(device: DeviceId): { device: DeviceId; person: PersonId; n: number | null; confirmed: boolean }[] {
    const e = this.set.now, t = e.now, own = t.deviceOwner.get(device);
    return this.set.controls.flatMap(({ id, rec: r }) => (r.type === "device_add" && r.device === device && r.person !== own && t.deviceOwner.get(r.new_device.device) === r.person && t.deviceHere(r.new_device.device)
      ? [{ device: r.new_device.device, person: r.person, n: e.positions.get(id) ?? null, confirmed: !t.unconfirmed.has(r.new_device.device) }] : []));
  }
  /** `stay`: of the computers they let in for others, the honest ones. `standBehind`: of the keeper_assigns this person's recovery keys made, the ones the owner accepts. */
  removeMember(person: PersonId, stay: DeviceId[] = [], standBehind?: Rid[]): Held {
    const e = this.set.now, drop = [...e.now.recovery].filter(([, k]) => k.person === person).map(([sign_pub]) => ({ sign_pub, assigns: standBehind ?? this.assignsBy({ recovery: sign_pub }) }));
    const go = e.now.goesWith(person, stay, e.now.isOwners(this.me.id)), named = e.now.letInBy(person).filter((d) => !go.includes(d));
    if ([...(e.now.people.get(person)?.devices.keys() ?? []), ...go].includes(e.terms.keeper)) throw new NotAllowed("KEEPER", "name another main computer first");
    return this.make("member_remove", { person, upto: this.upto(person, "team"), ...this.keep(person, "team"), ...(named.length ? { stay: named } : {}), rekey: this.rekeyFor("team", person, this.readers("team", person).filter((d) => !go.includes(d.device)), drop), ...(drop.length ? { drop } : {}) });
  }

  leave(): Held {
    const e = this.set.now, drop = [...e.now.recovery].filter(([, k]) => k.person === this.person).map(([sign_pub]) => ({ sign_pub, assigns: this.assignsBy({ recovery: sign_pub }) }));
    if (e.now.people.get(this.person)?.devices.has(e.terms.keeper)) throw new NotAllowed("KEEPER", "name another main computer first");
    return this.make("member_leave", { upto: this.upto(this.person, "team"), ...this.keep(this.person, "team"), ...(drop.length ? { drop } : {}) });
  }

  /** "The three numbers were the same". One's own other computer: for everything. Someone else's: for one scope; "team" lets it do more than write. */
  confirm(device: DeviceId, scope?: ScopeId): Held { return this.make("device_confirm", { person: this.#now.deviceOwner.get(device) ?? "", device_id: device, ...(scope ? { scope } : {}) }); }
  /** Computers that wait for someone to confirm them, and the scopes this person can do it for ("team" among them); `mine`: for everything at once. */
  unconfirmed(): { device: DeviceId; person: PersonId; mine: boolean; scopes: ScopeId[] }[] {
    const t = this.#now, me = this.person, own = !t.unconfirmed.has(this.me.id);
    if (!t.acts(this.me.id)) return [];
    return [...t.unconfirmed].filter(([d]) => deviceIsHere(this.set.now, d) && d !== this.me.id).map(([device, u]) => {
      const person = t.deviceOwner.get(device)!, scopes = [...t.scopes].filter(([id, s]) => !u.scopes.has(id) && s.members.has(person) && s.members.has(me) && t.confirmed(this.me.id, id) && (id !== "team" || person === me || me === t.owner)).map(([id]) => id);
      return { device, person, mine: person === me && own, scopes };
    }).filter((x) => x.mine || x.scopes.length);
  }

  // ---- scopes and documents ----
  createScope(skind: "group" | "project" | "chat", people: PersonId[], salt = randomId()): Held {
    const members = [...new Set([this.person, ...people])], key = this.ring.layer.newKey(1), scope = scopeIdOf({ team: this.set.team, device: this.me.id, salt, skind, members, kid: key.kid }), at = { team: this.set.team, scope };
    const to = members.flatMap((p) => [...(this.#now.people.get(p)?.devices.values() ?? [])]).filter((d) => deviceIsHere(this.set.now, d.device) && this.#now.confirmed(d.device, scope));
    this.ring.add(at, key);
    return this.make("scope_create", { scope, salt, skind, members, kid: key.kid, wraps: this.ring.layer.grant(at, key, to.map((d) => ({ id: d.device, box_pub: d.box_pub }))) });
  }
  addToScope(scope: ScopeId, person: PersonId): Held {
    return this.make("scope_add", { scope, person, wraps: this.#present(scope, [...(this.#now.people.get(person)?.devices.values() ?? [])].filter((d) => this.#now.confirmed(d.device, scope))) });
  }
  removeFromScope(scope: ScopeId, person: PersonId): Held {
    return this.make("scope_remove", { scope, person, upto: this.upto(person, scope), ...this.keep(person, scope), rekey: this.rekeyFor(scope, person) });
  }
  leaveScope(scope: ScopeId): Held { return this.make("scope_leave", { scope, person: this.person, upto: this.upto(this.person, scope), ...this.keep(this.person, scope) }); }
  /** The title is locked with the scope's key, bound to its document. */
  createDoc(dkind: DocKind, scope: ScopeId, acl: Acl, title: string): Held {
    const key = this.writeKey(scope);
    if (!key) throw new NotAllowed("NO_KEY", "doc_create");
    const salt = randomId(), doc = docIdOf({ team: this.set.team, device: this.me.id, salt, scope, dkind, acl });
    const at = { team: this.set.team, scope, epoch: key.epoch, kid: key.kid, doc, device: this.me.id, dseq: 0 };
    return this.make("doc_create", { doc, salt, dkind, scope, acl, title_ct: this.ring.layer.encrypt(at, key.key, new TextEncoder().encode(title)) });
  }
  setAcl(doc: string, acl: Acl): Held {
    const d = this.#now.docs.get(doc), scope = d?.scope ?? "team", upto: Upto = {};
    if (d) for (const p of this.#now.scopes.get(scope)?.members ?? []) {
      const u = this.upto(p, scope)[scope];
      if (u && p !== this.person) upto[scope] = { ...upto[scope], ...u };
    }
    return this.make("acl_set", { doc, scope, acl, upto });
  }

  // ---- the keeper, recovery, the owner ----
  /** With a recovery key: the trusted person's takeover, or the owner's own key. `above`: a term that was given away already, though this disk does not know it. */
  assignKeeper(keeper: DeviceId, key?: Identity, above = 0): Held {
    const e = this.set.now, own = this.set.controls.some((h) => h.rec.type === "device_add" && h.rec.new_device.device === keeper && h.rec.device === this.me.id && e.verdicts.get(h.id)!.status !== "refused");
    if (!own && !mayReceive(e, keeper, "team")) throw new NotAllowed("NOT_MEMBER", "keeper_assign");
    // One term higher; or, if somebody has gone as high as one may (CONTRACT 6.3), the same term with a better right.
    let why = "LIMIT";
    for (const term of [Math.max(e.terms.term, above) + 1, e.terms.term]) {
      if (term < 2) continue;
      const h = this.make("keeper_assign", { term, keeper, ...(key ? { recovery: key.sign.pub } : {}) }, key), rank = e.now.assignRank(h.id, h.rec as KeeperAssign);
      if (typeof rank === "string") throw new NotAllowed(rank, "keeper_assign");
      const { terms, verdicts } = this.set.tryWith([h]), v = verdicts.get(h.id)!;
      if ((v.status === "waiting" && own) || (v.status === "now" && terms.term === term && terms.keeper === keeper)) return h; // waiting: a computer of one's own that has no number yet
      why = v.code ?? why;
    }
    throw new NotAllowed(why, "keeper_assign");
  }
  /** `rescue`: the owner's own rescue key, at hand in the setup step that makes it. A computer alone cannot make a trusted person. */
  trust(person: PersonId, key: { sign_pub: B64; box_pub: B64; accept: B64 }, rescue: SignKeys): Held {
    const now = this.writeKey("team"), rescue_sig = signTrusted({ team: this.set.team, person, sign_pub: key.sign_pub, box_pub: key.box_pub }, rescue);
    return this.make("recovery_set", { drop: [], add: [{ person, ...key, rescue_sig }], recovery_wraps: now ? this.ring.layer.grant({ team: this.set.team, scope: "team" }, now, [{ id: key.sign_pub, box_pub: key.box_pub }]) : [] });
  }
  dropTrusted(sign_pub: B64, standBehind = this.assignsBy({ recovery: sign_pub })): Held { return this.make("recovery_set", { add: [], drop: [{ sign_pub, assigns: standBehind }], recovery_wraps: [] }); }
  /** `trustUntil`: for each old computer, the keeper_assigns the owner stands behind (default: those that stand now). */
  ownerReturn(rescue: Identity, trusted?: Record<DeviceId, Rid[]>, stay: DeviceId[] = []): Held {
    const t = this.#now, owner = t.people.get(t.owner)!, olds = [...owner.devices.keys()];
    const retire: OwnerReturn["retire"] = olds.map((d) => ({ old_device: d, upto: this.upto(owner.person, "team", d), ...this.keep(owner.person, "team", d), assigns: trusted?.[d] ?? this.assignsBy({ device: d }) }));
    const mine = newDevice(this.me, { team: this.set.team, person: owner.person, act: "return", ref: t.turn + 1 }), go = t.goesWith(owner.person, stay, true), named = t.letInBy(owner.person).filter((d) => !go.includes(d)), left = [...this.readers("team", owner.person).filter((d) => !go.includes(d.device)), mine];
    return this.make("owner_return", { turn: t.turn + 1, person: owner.person, new_device: mine, recovery: rescue.sign.pub, retire, ...(named.length ? { stay: named } : {}), wraps: this.#present("team", [mine]), rekey: this.rekeyFor("team", owner.person, left) }, rescue);
  }
  replaceRescue(old: Identity, next: Identity): Held {
    const t = this.#now, key = this.writeKey("team");
    return this.make("rescue_replace", { turn: t.turn + 1, recovery: old.sign.pub, next: { sign_pub: next.sign.pub, box_pub: next.box.pub, accept: acceptRecovery(this.set.team, t.owner, next) }, assigns: this.assignsBy({ recovery: old.sign.pub }),
      recovery_wraps: key ? this.ring.layer.grant({ team: this.set.team, scope: "team" }, key, [{ id: next.sign.pub, box_pub: next.box.pub }]) : [] }, old);
  }

  /** The owner gives the team to somebody: signed by her computer and by her rescue key, since whoever only has the computer must not be able to. `next`: made on the new owner's computer. */
  handOver(new_owner: PersonId, next: { sign_pub: string; box_pub: string; accept: string }, rescue: Identity): Held {
    const t = this.set.now.ordered, claim_id = randomId(), at = { n: t.at, id: t.order }, r = { sign_pub: next.sign_pub, box_pub: next.box_pub, accept: next.accept };
    return this.make("owner_claim", { claim_id, at, new_owner, trusted: rescue.sign.pub, rescue: r, trusted_sig: signClaim({ team: this.set.team, claim_id, at, new_owner, rescue: r, admin: this.person }, rescue.sign) });
  }
  /** The keeper's word that a claim has had its notice. The old owner's keeper_assigns that had a number before the claim go on counting. */
  changeOwner(claim: Rid): Held {
    const t = this.set.now.ordered, n = t.claims.get(claim)?.n ?? 0;
    return this.make("owner_change", { claim, assigns: [...t.ownAssigns].filter(([, at]) => at < n).map(([id]) => id).slice(-100) });
  }

  // ---- what LiOS does by itself ----
  /** Everyone could do these, but one is enough: the first of those who have what it takes and are connected here, the keeper before all. */
  #myTurn(able: Iterable<DeviceId>, online: ReadonlySet<DeviceId>): boolean {
    const { keeper } = this.set.now.terms, first = [...able].filter((d) => d === this.me.id || online.has(d)).sort((a, b) => Number(b === keeper) - Number(a === keeper) || (a < b ? -1 : 1))[0];
    return first === undefined || first === this.me.id;
  }
  /** New keys, missing keys, and a word for what others wrote before they went. One at a time: each changes what is left. */
  chore(online: ReadonlySet<DeviceId> = new Set()): Held | null {
    const e = this.set.now, t = e.now;
    if (!deviceIsHere(e, this.me.id) || !t.acts(this.me.id)) return null;
    // Two main computers for one term, and some of us stand with each: the next term, with the one that numbers here, brings all together (6.3).
    if (e.terms.rival && t.isOwners(this.me.id) && this.#myTurn([...t.people.get(t.owner)!.devices.keys()].filter((d) => t.acts(d)), online)) return this.assignKeeper(e.terms.keeper);
    // Handed over by the owner herself: the main computer writes it down at once.
    if (e.terms.keeper === this.me.id && e.terms.started && !e.terms.split && !e.terms.stopped && !e.terms.sides?.waits) for (const [id, c] of e.ordered.claims)
      if (e.ordered.given(c.claim) && !c.dead && !e.ordered.stopped.has(id) && !this.set.controls.some((h) => (h.rec.type === "owner_change" || h.rec.type === "owner_stop") && h.rec.claim === id)) return this.changeOwner(id);
    // After a change the line goes on with a key of the present owner (5.5.6); until then what the old owner named still holds it up.
    const named = t.named.get(e.terms.term)?.key;
    if (e.ordered.changes.length && e.terms.started && !e.terms.split && !e.terms.sides?.waits && t.isOwners(this.me.id) && !(named !== undefined && (named === t.ownerKey || t.isOwners(named))) && this.#myTurn([...t.people.get(t.owner)!.devices.keys()].filter((d) => t.acts(d)), online))
      return this.assignKeeper(t.isOwners(e.terms.keeper) ? e.terms.keeper : this.me.id);
    for (const [scope, s] of t.scopes) {
      if (!e.ordered.scopes.has(scope) || !s.members.has(this.person) || e.early.left.has(place(scope, this.person))) continue;
      const settling = [...s.departed.values()].some((x) => !x.by), has = !!this.ring.get(scope, s.kid);
      const readers = this.readers(scope).map((d) => d.device), holders = readers.filter((d) => s.holders.has(d) && t.acts(d));
      const underWay = this.set.controls.some((h) => h.rec.type === "rekey" && h.scope === scope && e.verdicts.get(h.id)!.status === "now");
      // A key that was made for this computer too and does not open: step past it, once nobody else is doing so.
      if (!has && s.holders.has(this.me.id) && !underWay && s.keys.some((kid) => this.ring.get(scope, kid))) return this.rekey(scope);
      if (has && ((this.writeKey(scope) === null && !this.#waitsForKey(scope)) || (settling && !underWay)) && this.#myTurn(holders, online)) return this.rekey(scope);
      const missing = this.#missing(scope, online);
      if (missing) return missing;
      if (has && scope !== "team" && !underWay && !settling && this.unnamed(scope).size) return this.rekey(scope);
    }
    return null;
  }
  /**
   * A key that was handed to that computer does not open for it: this one gives it once more, once. If it is rubbish again, the next one who
   * holds the key does the same (CONTRACT 5).
   */
  handAgain(peer: DeviceId, lacks: readonly { scope: ScopeId; kid: B64 }[]): Held | null {
    const e = this.set.now, t = e.now, to = t.people.get(t.deviceOwner.get(peer) ?? "")?.devices.get(peer);
    if (!to || !deviceIsHere(e, peer) || !deviceIsHere(e, this.me.id) || !t.acts(this.me.id)) return null;
    for (const { scope, kid } of lacks) {
      const s = t.scopes.get(scope), key = this.ring.get(scope, kid);
      if (!s?.keys.includes(kid) || !key || !s.members.has(this.person) || !this.readers(scope).some((d) => d.device === peer)) continue;
      if (this.set.controls.some((h) => h.rec.type === "key_grant" && h.rec.device === this.me.id && h.scope === scope && h.rec.kid === kid && h.rec.wraps.some((w) => w.to === peer))) continue;
      return this.grant(scope, key, [to]);
    }
    return null;
  }
  /**
   * Words wait here for a room whose maker was let go before it had a number: nobody has said anything in it yet, so it does not count, and so
   * nothing can be said. A first record that gives nothing away makes it count (see `Team.vouched`).
   */
  speakUp(scope: ScopeId): Held | null {
    const e = this.set.now, made = this.set.controls.find((h) => h.rec.type === "scope_create" && h.scope === scope), r = made?.rec;
    if (r?.type !== "scope_create" || e.now.scopes.has(scope) || e.verdicts.get(made!.id)!.code !== "NOT_MEMBER" || !r.members.includes(this.person) || !e.now.acts(this.me.id) || !deviceIsHere(e, this.me.id) || !e.now.confirmed(this.me.id, scope)) return null;
    if (this.set.controls.some((h) => h.scope === scope && h.rec.type !== "team_genesis" && (h.rec as ControlRecord).device === this.me.id)) return null;
    return this.make("key_grant", { scope, epoch: 1, kid: r.kid, wraps: [] });
  }
  /** Keys that were handed to this computer and do not open. */
  lacks(): { scope: ScopeId; kid: B64 }[] {
    const e = this.set.now, out = new Map<string, { scope: ScopeId; kid: B64 }>();
    for (const h of this.set.controls) {
      const r = h.rec as ControlRecord, kid = "rekey" in r ? r.rekey.kid : r.type === "key_grant" || r.type === "scope_create" ? r.kid : r.type === "member_add" || r.type === "device_add" || r.type === "scope_add" ? e.now.scopes.get(h.scope)?.kid : undefined;
      if (kid === undefined || out.size >= LACKS_MAX || !e.now.scopes.get(h.scope)?.keys.includes(kid) || this.ring.get(h.scope, kid) || !this.#counts(h)) continue;
      if (carried(h).some((w) => w.to === this.me.id)) out.set(`${h.scope}/${kid}`, { scope: h.scope, kid });
    }
    return [...out.values()];
  }
  /**
   * Computers that have gone, with changes in this scope that were here before they went and that nobody has named yet. What came later is
   * not vouched for, since it could be written afterwards; except what this machine wrote itself with keys it no longer uses (5.4).
   */
  unnamed(scope: ScopeId): Map<DeviceId, Head> {
    const e = this.set.now, s = e.now.scopes.get(scope), out = new Map<DeviceId, Head>(), came = this.set.arrival;
    for (const [d, x] of s?.departed ?? []) {
      const row = x.by && e.chains.rows.get(place(scope, d));
      if (!row) continue;
      const took = this.set.controls.find((h) => { const r = h.rec; return this.#counts(h) && ((r.type === "device_retire" && r.old_device === d) || (r.type === "member_remove" && r.person === e.now.deviceOwner.get(d)) || (r.type === "member_leave" && r.device === d) || (r.type === "owner_return" && r.retire.some((y) => y.old_device === d))); });
      if (!took && !this.myOld.has(d)) continue;
      let head: Head | undefined, open = false;
      for (let n = 1; row.has(n); n++) {
        // Used twice: the numbered one, or else the same one for everybody. The other is said again by whoever wrote it.
        const all = row.get(n)!.filter((h) => (h.rec as Change).dprev === (head?.id ?? this.set.team)), next = all.find((h) => e.positions.has(h.id)) ?? all.sort((a, b) => (a.id < b.id ? -1 : 1))[0];
        if (!next || (!this.myOld.has(d) && came(next.id) > came(took!.id))) break;
        head = { dseq: n, id: next.id }; open ||= !e.positions.has(next.id) && ["NOT_MEMBER", "EQUIVOCATION"].includes(e.verdicts.get(next.id)!.code ?? "");
      }
      if (head && open) out.set(d, head);
    }
    return out;
  }
  /** A fit key exists, it only has not reached this computer: a grant will bring it. */
  #waitsForKey(scope: ScopeId): boolean {
    const may = new Set(this.readers(scope).map((d) => d.device));
    return this.set.controls.some((h) => h.scope === scope && "rekey" in h.rec && this.set.now.verdicts.get(h.id)!.status === "now" && !this.ring.get(scope, h.rec.rekey.kid) && h.rec.rekey.wraps.every((w) => may.has(w.to)));
  }
  /** Keys used in this scope that some reader was never handed and cannot reach through a newer one. */
  #missing(scope: ScopeId, online: ReadonlySet<DeviceId>): Held | null {
    const e = this.set.now, s = e.now.scopes.get(scope)!, under = new Map<B64, B64>(), given = new Map<B64, Set<string>>(), used = new Set<B64>([s.kid]);
    for (const h of this.set.controls) if (h.scope === scope && this.#counts(h)) {
      const r = h.rec as ControlRecord;
      if ("rekey" in r) {
        // The way back to the older key can be rubbish. Whoever holds both keys sees it, and hands out the older one (CONTRACT 5).
        const key = this.ring.get(scope, r.rekey.kid);
        if (!key || this.ring.layer.openPrevious({ team: this.set.team, scope }, key, r.rekey.prev)) under.set(r.rekey.kid, r.rekey.prev.kid); else used.add(r.rekey.prev.kid);
        used.add(r.rekey.kid);
      }
      const kid = "rekey" in r ? r.rekey.kid : r.type === "key_grant" || r.type === "scope_create" ? r.kid : null;
      if (kid) { const g = given.get(kid) ?? new Set(); for (const w of r.type === "owner_return" ? r.rekey.wraps : carried(h)) g.add(w.to); given.set(kid, g); }
    }
    for (const d of s.holders) (given.get(s.kid) ?? given.set(s.kid, new Set()).get(s.kid)!).add(d);
    for (const [key, row] of e.chains.rows) if (key.startsWith(`${scope}/`)) for (const all of row.values()) for (const h of all) used.add((h.rec as Change).kid);
    const readers = this.readers(scope);
    for (const kid of used) {
      const key = this.ring.get(scope, kid);
      if (!key) continue;
      const reachedId = (d: DeviceId) => { for (const [k, g] of given) if (g.has(d)) for (let x: B64 | undefined = k, n = 0; x && n < 10_000; x = under.get(x), n++) if (x === kid) return true; return false; };
      const without = readers.filter((d) => !reachedId(d.device));
      if (without.length && this.#myTurn(readers.map((d) => d.device).filter(reachedId), online)) return this.grant(scope, key, without);
    }
    return null;
  }
}
