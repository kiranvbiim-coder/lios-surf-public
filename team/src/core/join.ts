// How a new computer gets in (CONTRACT 5.3): the invitation, the request, the numbers two people compare. It ends with a person's yes;
// the member_add itself is written by the author's side.
import type { NewDevice } from "../contract.ts";
import { JOIN_MAX_BYTES, SAS_MAX_ATTEMPTS, type DeviceId, type DeviceKeys, type InviteId, type Message, type PersonId, type TeamId } from "../contract.ts";
import { b64d, b64e, canonical, parseStrict } from "../codec.ts";
import { b16, b32, fits, list, name, signKey, text } from "./fields.ts";
import { isMessage } from "./messages.ts";
import type { RecordSet } from "./held.ts";
import { deviceAccepts, deviceIdOf, joinProven, newDevice, newIdentity, proveJoin, Secret, type BoxKeys, type Identity, type SignKeys } from "./records.ts";
import { commitTo, freshKey, numbers, type Join } from "./sas.ts";

/** Strangers may say little, and nothing long. */
const small = (m: Message): boolean => canonical(m).length <= JOIN_MAX_BYTES;
const secretKey = (v: unknown): boolean => typeof v === "string" && /^[A-Za-z0-9_-]{85}[AQgw]$/.test(v);
/** What is sent to the person by mail or messenger. Whoever has it can ask, so it is a secret. */
export interface Invitation { team: TeamId; team_name: string; invite_id: InviteId; key: SignKeys; inviter: DeviceId; reach: string[]; for?: PersonId }
export const invitationText = (i: Invitation): string => b64e(canonical({ team: i.team, team_name: i.team_name, invite_id: i.invite_id, key: b64e(i.key.secret), pub: i.key.pub, inviter: i.inviter, reach: i.reach.slice(0, 3), ...(i.for ? { for: i.for } : {}) }));
export function readInvitation(t: string): Invitation | null {
  try {
    const v = parseStrict(b64d(t.trim()));
    if (!fits(v, { must: { team: b32, team_name: name, invite_id: b16, key: secretKey, pub: signKey, inviter: b32, reach: list(text, 0, 3) }, may: { for: b32 } })) return null;
    return { team: v.team as string, team_name: v.team_name as string, invite_id: v.invite_id as string, key: { pub: v.pub as string, secret: new Secret(b64d(v.key as string)) }, inviter: v.inviter as string, reach: v.reach as string[], ...(v.for ? { for: v.for as string } : {}) };
  } catch { return null; }
}

/** Where a team is and who can be called there. Any member may give it to the owner whose computer is gone; it opens nothing. */
export interface TeamPlace { team: TeamId; team_name: string; reach: string[] }
export const placeText = (p: TeamPlace): string => b64e(canonical({ team: p.team, team_name: p.team_name, reach: p.reach.slice(0, 3) }));
export function readPlace(t: string): TeamPlace | null {
  try { const v = parseStrict(b64d(t.trim())); return fits(v, { must: { team: b32, team_name: name, reach: list(text, 1, 3) } }) ? { team: v.team as string, team_name: v.team_name as string, reach: v.reach as string[] } : null; } catch { return null; }
}

export interface Step { send: Message[]; numbers?: string; ended?: string }
/** The new computer's side. */
export class Joining {
  readonly join: Join;
  #key: BoxKeys | null = null;
  #commit: string | null = null;
  #over = false;
  constructor(readonly invitation: Invitation, personName: string, /** the same for every attempt of one newcomer */ readonly me: Identity = newIdentity()) {
    const { team, invite_id } = invitation, person = invitation.for ?? this.me.id;
    const devices: [NewDevice] = [newDevice(this.me, { team, person, act: invitation.for ? "add" : "join", ref: invite_id })], body = { team, invite_id, person, devices };
    this.join = { t: "join", ...body, name: personName, join_proof: proveJoin(body, invitation.key) };
  }
  start(): Message[] { return [this.join]; }
  receive(m: Message): Step {
    if (!isMessage(m)) return { send: [{ t: "bye", reason: "unexpected" }], ended: "unexpected" };
    const end = (ended: string): Step => { this.#over = true; return { send: [{ t: "bye", reason: ended }], ended }; };
    if (this.#over) return { send: [] };
    if (m.t === "ping") return { send: [{ t: "pong" }] };
    if (m.t === "join_status") return m.status === "refused" ? { send: [], ended: "refused" } : { send: [] };
    if (m.t !== "sas") return end("unexpected");
    if (m.step === "commit") {
      if (this.#commit) return end("unexpected");
      this.#commit = m.commit; this.#key = freshKey();
      return { send: [{ t: "sas", step: "key", key: this.#key.pub }] };
    }
    if (!this.#commit || !this.#key) return end("unexpected");
    if (commitTo(m.key, this.join) !== this.#commit) return end("the other side changed its key");
    const n = numbers(this.join, { device: this.invitation.inviter, key: m.key }, this.#key.pub, this.#key.secret, m.key);
    return n ? { send: [], numbers: n } : end("unusable key");
  }
}

const OPEN_PER_INVITATION = 15; // three let whoever found the invitation fill it at once; with twenty the inviter would see a crowd (8.09, 46b)
interface Request { join: Join; at: number; key?: BoxKeys; numbers?: string }
/** A member's computer, towards strangers. Only an owner's or admin's computer can say yes. */
export class JoinDesk {
  readonly requests = new Map<DeviceId, Request>();
  /** Invitations that more computers asked with than have a place: somebody who was not meant has it. Cancel it and send a new one. */
  readonly crowded = new Set<InviteId>();
  /**
   * The computer whose signed answer the person here has pasted, one for each invitation. The host fills and empties it; after a restart it is
   * empty, as the pasted answer is gone too. It has a place of its own on the list, and nothing else: the same numbers, tries and yes as anyone.
   */
  readonly expected = new Map<InviteId, DeviceId>();
  /** Attempts per invitation where the numbers were known and no yes followed. The host keeps them over a restart. */
  constructor(readonly set: RecordSet, readonly me: () => DeviceId, readonly failed = new Map<InviteId, number>()) {}

  /** Null: not for strangers, close. */
  receive(peer: DeviceId, m: Message, now: number): Message[] | null {
    const r = this.requests.get(peer);
    if (!small(m)) return null;
    if (m.t === "join") {
      if (r) return null; // one at a time
      if (!this.#fine(peer, m)) return [{ t: "join_status", status: "refused" }];
      // Whoever found the invitation cannot shut out the one it was meant for: the oldest that nobody here has looked at makes room, and it is said.
      const awaited = this.expected.get(m.invite_id), open = [...this.requests].filter(([d, x]) => x.join.invite_id === m.invite_id && d !== awaited);
      if (peer !== awaited && open.length >= OPEN_PER_INVITATION) {
        this.crowded.add(m.invite_id); const oldest = open.find(([, x]) => !x.key);
        if (!oldest) return [{ t: "join_status", status: "refused" }];
        this.requests.delete(oldest[0]);
      }
      this.requests.set(peer, { join: m, at: now });
      return [{ t: "join_status", status: "waiting" }];
    }
    if (m.t !== "sas" || m.step !== "key" || !r?.key || r.numbers) return null;
    const n = numbers(r.join, { device: this.me(), key: r.key.pub }, m.key, r.key.secret, m.key);
    if (!n) { this.requests.delete(peer); return null; }
    r.numbers = n; r.at = now;
    return [{ t: "sas", step: "key", key: r.key.pub }]; // only now, after theirs is fixed
  }
  /** The invitation is good and this very computer asks. */
  #fine(peer: DeviceId, j: Join): boolean {
    const { now, early } = this.set.now, i = now.invites.get(j.invite_id), role = now.people.get(now.deviceOwner.get(this.me()) ?? "")?.role;
    if (j.team !== this.set.team || !i || i.used || now.revoked.has(j.invite_id) || early.revoked.has(j.invite_id)) return false;
    if (role !== "owner" && !(role === "admin" && i.role === "member")) return false; // this computer's person cannot let anyone in
    const [d] = j.devices;
    if (d.device !== peer || deviceIdOf(d.sign_pub) !== d.device || now.deviceOwner.has(d.device) || j.person !== (i.for ?? d.device)) return false;
    if (!deviceAccepts(d, { team: j.team, person: j.person, act: i.for !== undefined ? "add" : "join", ref: j.invite_id })) return false;
    return joinProven(j, j.join_proof, i.pub) && (this.failed.get(j.invite_id) ?? 0) < SAS_MAX_ATTEMPTS;
  }
  /** Someone here wants to look at this request: the two computers make the numbers. */
  begin(peer: DeviceId): Message[] {
    const r = this.requests.get(peer);
    if (!r || r.key) return [];
    r.key = freshKey();
    return [{ t: "sas", step: "commit", commit: commitTo(r.key.pub, r.join) }];
  }
  /**
   * The person's answer to "are the numbers the same?". `accept`: exactly what was asked for, to write member_add or device_add with.
   * `revoke`: the third failed attempt; the invitation has to go.
   */
  answer(peer: DeviceId, same: boolean): { accept?: Join; revoke?: InviteId } {
    const r = this.requests.get(peer);
    if (!r?.numbers) return {};
    if (same) { this.requests.delete(peer); return { accept: r.join }; }
    return this.gone(peer);
  }
  /** The connection ended. Whoever had seen the numbers and left has used up an attempt. */
  gone(peer: DeviceId): { revoke?: InviteId } {
    const r = this.requests.get(peer);
    this.requests.delete(peer);
    if (!r?.numbers) return {};
    const id = r.join.invite_id, n = (this.failed.get(id) ?? 0) + 1;
    this.failed.set(id, n);
    return n >= SAS_MAX_ATTEMPTS ? { revoke: id } : {};
  }
  /** Ten minutes without news. */
  expired(now: number): DeviceId[] { return [...this.requests].filter(([, r]) => now - r.at > 600_000).map(([d]) => d); }
}
export type { DeviceKeys };
