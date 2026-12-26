// Reading, signing and naming records (CONTRACT 1). `read` turns bytes into a Held record or a refusal; nothing here knows the team's state.
import { createHash } from "node:crypto";
import sodium from "libsodium-wrappers";
import { MAX_RECORD_BYTES, VERSION, type AnyRecord, type DeviceId, type DeviceKeys, type NewDevice, type RefusalCode, type Rid, type ScopeId, type TeamId } from "../contract.ts";
import { b64d, b64e, canonical, concat, parseStrict, sigdata, tag } from "../codec.ts";
import { b32, fits, isObject, RECORD_FIELDS } from "./fields.ts";

await sodium.ready;

/** A record as kept in memory. `signedBy` remembers a finished signature check, so each is done once. */
export interface Held { readonly id: Rid; readonly rec: AnyRecord; readonly scope: ScopeId; readonly size: number; signedBy?: { key: string; ok: boolean }; proof?: boolean; /** Checked before on this computer and kept in its own store since. */ checked?: true }
export type Read = { ok: Held } | { refused: RefusalCode; id?: Rid; detail: string };

export const sha256 = (...parts: Uint8Array[]): Uint8Array => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};
const RID = tag("rid"), DEVICE = tag("device");
export const ridOfBytes = (bytes: Uint8Array): Rid => b64e(sha256(RID, bytes));
export const deviceIdOf = (sign_pub: string): DeviceId => b64e(sha256(DEVICE, b64d(sign_pub)));
export const scopeOf = (rec: AnyRecord): ScopeId => (("scope" in rec ? rec.scope : undefined) ?? "team");
export const encode = (rec: AnyRecord): Uint8Array => canonical(rec);
/** A record this computer made itself. */
export function hold(rec: AnyRecord): Held {
  const r = read(encode(rec), "team" in rec ? rec.team : undefined);
  if ("refused" in r) throw new Error(`${rec.type}: ${r.refused}: ${r.detail}`);
  return r.ok;
}

/** `team` undefined: only a genesis is accepted, and its id is the team. */
export function read(bytes: Uint8Array, team: TeamId | undefined): Read {
  if (bytes.length > MAX_RECORD_BYTES) return { refused: "MALFORMED", detail: "too large" };
  let v: unknown;
  try { v = parseStrict(bytes); } catch (e) { return { refused: "MALFORMED", detail: (e as Error).message }; }
  if (!isObject(v) || !Number.isSafeInteger(v.v) || (v.v as number) < 1 || typeof v.type !== "string") return { refused: "MALFORMED", detail: "no version or type" };
  const id = ridOfBytes(bytes);
  if (v.v !== VERSION) return v.team !== undefined && v.team !== team ? { refused: "WRONG_TEAM", id, detail: "" } : { refused: "UNSUPPORTED_VERSION", id, detail: `version ${v.v}` };
  const shape = Object.hasOwn(RECORD_FIELDS, v.type) ? RECORD_FIELDS[v.type] : undefined;
  if (!shape || !fits(v, shape)) return { refused: "MALFORMED", id, detail: `fields of ${v.type.slice(0, 40)}` };
  const rec = v as unknown as AnyRecord;
  const wrong = inconsistent(rec);
  if (wrong) return { refused: "MALFORMED", id, detail: wrong };
  if (!acceptsHold(rec)) return { refused: "BAD_SIGNATURE", id, detail: "the new computer did not agree to this" };
  if ((rec.type === "team_genesis" ? id : rec.team) !== team && !(rec.type === "team_genesis" && team === undefined)) return { refused: "WRONG_TEAM", id, detail: "" };
  share(rec);
  return { ok: { id, rec, scope: scopeOf(rec), size: bytes.length } };
}

/** From this computer's own store, where everything was read in full once. Never for bytes from anywhere else (CONTRACT 8.1). */
export function readChecked(bytes: Uint8Array): Held {
  const rec = JSON.parse(new TextDecoder().decode(bytes)) as AnyRecord;
  share(rec);
  return { id: ridOfBytes(bytes), rec, scope: scopeOf(rec), size: bytes.length, checked: true };
}

const names = new Map<string, string>();
/** Hundreds of records name the same order, and a computer writes thousands: they share one text in memory instead of each having its own. */
function share(rec: AnyRecord): void {
  if (!("last" in rec)) return;
  if (names.size > 100_000) names.clear();
  const one = (s: string): string => { const have = names.get(s); if (have === undefined) names.set(s, s); return have ?? s; };
  const r = rec as { last: string; device: string; team: string; author?: string };
  r.last = one(r.last); r.device = one(r.device); r.team = one(r.team); if (r.author !== undefined) r.author = one(r.author);
}

type Made<T extends "scope_create" | "doc_create"> = Extract<AnyRecord, { type: T }>;
/**
 * Nobody chooses the id of a scope or a document (CONTRACT 5), so nobody can take someone else's. It comes from everything that says what
 * the thing is, so two records with one id cannot promise different things.
 */
export const scopeIdOf = ({ team, device, salt, skind, members, kid }: Pick<Made<"scope_create">, "team" | "device" | "salt" | "skind" | "members" | "kid">): ScopeId => idFrom("scope", { team, device, salt, skind, members, kid });
export const docIdOf = ({ team, device, salt, scope, dkind, acl }: Pick<Made<"doc_create">, "team" | "device" | "salt" | "scope" | "dkind" | "acl">): string => idFrom("doc", { team, device, salt, scope, dkind, acl });
const idFrom = (kind: "scope" | "doc", said: object): string => b64e(sha256(tag(kind), canonical(said)).slice(0, 16));
const keysMatch = (d: DeviceKeys): boolean => deviceIdOf(d.sign_pub) === d.device;
/** Contradictions inside one record. */
function inconsistent(r: AnyRecord): string | null {
  switch (r.type) {
    case "team_genesis":
      if (!keysMatch(r.owner)) return "device id is not the hash of its key";
      return r.owner.person === r.owner.device && r.recovery.person === r.owner.person ? null : "the owner's person id is the first device";
    case "change": return (r.dseq === 1) === (r.dprev === r.team) ? null : "dprev does not fit dseq";
    case "member_add":
      if (!r.devices.every(keysMatch)) return "device id is not the hash of its key";
      return r.person === r.devices[0]!.device ? null : "the person id is the first device";
    case "device_add":
      if (!keysMatch(r.new_device)) return "device id is not the hash of its key";
      return (r.invite_id === undefined) === (r.join_proof === undefined) ? null : "invite_id and join_proof go together";
    case "owner_return":
      if (!keysMatch(r.new_device) || r.device !== r.new_device.device) return "not the new computer's own id";
      return r.retire.some((x) => x.old_device === r.device) || new Set(r.retire.map((x) => x.old_device)).size !== r.retire.length ? "retires itself, or one twice" : null;
    case "scope_create":
      if (r.scope !== scopeIdOf(r)) return "the id does not come from what it says";
      return new Set(r.members).size === r.members.length ? null : "member twice";
    case "doc_create": return r.doc === docIdOf(r) ? null : "the id does not come from what it says";
    case "term_start": return r.device === r.keeper ? null : "signed by another device";
    default: return null;
  }
}

/** Every new computer has signed its own adding, to this person and by this way (CONTRACT 1). */
function acceptsHold(r: AnyRecord): boolean {
  if (r.type === "member_add") return r.devices.every((d) => deviceAccepts(d, { team: r.team, person: r.person, act: "join", ref: r.invite_id }));
  if (r.type === "device_add") return deviceAccepts(r.new_device, { team: r.team, person: r.person, act: "add", ref: r.invite_id ?? r.device });
  return r.type !== "owner_return" || deviceAccepts(r.new_device, { team: r.team, person: r.person, act: "return", ref: r.turn });
}

// ---- signatures ----
/** Secret bytes that do not show themselves in a log, an error or JSON. */
export class Secret extends Uint8Array {
  toJSON(): string { return "[key]"; }
  override toString(): string { return "[key]"; }
  [Symbol.for("nodejs.util.inspect.custom")](): string { return "[key]"; }
}
export interface SignKeys { pub: string; secret: Secret }
export interface BoxKeys { pub: string; secret: Secret }
/** A computer's secrets, or a recovery key's. */
export interface Identity { id: DeviceId; sign: SignKeys; box: BoxKeys }
export function newIdentity(signSeed?: Uint8Array, boxSeed?: Uint8Array): Identity {
  const s = signSeed ? sodium.crypto_sign_seed_keypair(signSeed) : sodium.crypto_sign_keypair();
  const b = boxSeed ? sodium.crypto_box_seed_keypair(boxSeed) : sodium.crypto_box_keypair();
  const pub = b64e(s.publicKey);
  return { id: deviceIdOf(pub), sign: { pub, secret: new Secret(s.privateKey) }, box: { pub: b64e(b.publicKey), secret: new Secret(b.privateKey) } };
}
export const publicKeys = (i: Identity): DeviceKeys => ({ device: i.id, sign_pub: i.sign.pub, box_pub: i.box.pub });
/** Any record without its signature; keeps the difference between record types. */
export type Unsigned = AnyRecord extends infer R ? (R extends AnyRecord ? Omit<R, "sig"> : never) : never;
export function sign(rec: Unsigned, by: Identity): Held {
  const sig = b64e(sodium.crypto_sign_detached(sigdata(rec), by.sign.secret));
  const h = hold({ ...rec, sig } as AnyRecord);
  h.signedBy = { key: by.sign.pub, ok: true };
  return h;
}
export function signedWith(h: Held, sign_pub: string): boolean {
  if (h.checked) return true;
  if (h.signedBy?.key !== sign_pub) h.signedBy = { key: sign_pub, ok: verify(sigdata(h.rec), h.rec.sig, sign_pub) };
  return h.signedBy.ok;
}
export function verify(message: Uint8Array, sig: string, sign_pub: string): boolean {
  try { return sodium.crypto_sign_verify_detached(b64d(sig), message, b64d(sign_pub)); } catch { return false; }
}

// ---- proofs that are not records ----
/** How a new computer comes in. `ref`: the invitation, the computer that adds it, or the turn of the return. */
export interface Adding { team: TeamId; person: string; act: "join" | "add" | "return"; ref: string | number }
const deviceData = (d: DeviceKeys, a: Adding): Uint8Array => concat(tag("device"), canonical({ team: a.team, person: a.person, act: a.act, ref: a.ref, device: d.device, sign_pub: d.sign_pub, box_pub: d.box_pub }));
/** Without this anyone could put someone else's new computer on their own name first. */
export const newDevice = (me: Identity, a: Adding): NewDevice => { const d = publicKeys(me); return { ...d, accept: b64e(sodium.crypto_sign_detached(deviceData(d, a), me.sign.secret)) }; };
export const deviceAccepts = (d: NewDevice, a: Adding): boolean => verify(deviceData(d, a), d.accept, d.sign_pub);

export interface JoinBody { team: TeamId; invite_id: string; person: string; devices: readonly NewDevice[] }
const joinData = (b: JoinBody): Uint8Array => concat(tag("join"), canonical({ team: b.team, invite_id: b.invite_id, person: b.person, devices: b.devices }));
export const proveJoin = (b: JoinBody, invite: SignKeys): string => b64e(sodium.crypto_sign_detached(joinData(b), invite.secret));
export const joinProven = (b: JoinBody, proof: string, invite_pub: string): boolean => verify(joinData(b), proof, invite_pub);

export interface AcceptBody { team: TeamId; person: string; sign_pub: string; box_pub: string }
const acceptData = (b: AcceptBody): Uint8Array => concat(tag("recovery"), canonical({ team: b.team, person: b.person, sign_pub: b.sign_pub, box_pub: b.box_pub }));
/** The recovery person's agreement to be listed. */
export const acceptRecovery = (team: TeamId, person: string, key: Identity): string =>
  b64e(sodium.crypto_sign_detached(acceptData({ team, person, sign_pub: key.sign.pub, box_pub: key.box.pub }), key.sign.secret));
/** The owner's own rescue key agrees to a trusted person: a stolen laptop alone makes none (CONTRACT 6.3). */
const trustedData = (b: AcceptBody): Uint8Array => concat(tag("trusted"), canonical({ team: b.team, person: b.person, sign_pub: b.sign_pub, box_pub: b.box_pub }));
export const signTrusted = (b: AcceptBody, rescue: SignKeys): string => b64e(sodium.crypto_sign_detached(trustedData(b), rescue.secret));
export const trustedSigned = (b: AcceptBody, sig: string, ownerKey: string): boolean => verify(trustedData(b), sig, ownerKey);
export const recoveryAccepted = (b: AcceptBody, accept: string): boolean => verify(acceptData(b), accept, b.sign_pub);

/** The owner's own recovery key speaks for a new computer, to one receiver only (CONTRACT 5.4). */
export interface ReturnBody { team: TeamId; recovery: string; devices: NewDevice[]; to: DeviceId }
const returnData = (b: ReturnBody): Uint8Array => concat(tag("return"), canonical({ team: b.team, recovery: b.recovery, devices: b.devices, to: b.to }));
export const proveReturn = (b: ReturnBody, key: SignKeys): string => b64e(sodium.crypto_sign_detached(returnData(b), key.secret));
export const returnProven = (b: ReturnBody, sig: string): boolean => verify(returnData(b), sig, b.recovery);

/** "My next rescue key": from the computer of who is to be the owner, so the one who hands over knows whose key it is. */
export interface NextBody { team: string; person: string; device: string; sign_pub: string; box_pub: string; accept: string }
const nextData = (b: NextBody): Uint8Array => concat(tag("next-owner"), canonical({ team: b.team, person: b.person, device: b.device, sign_pub: b.sign_pub, box_pub: b.box_pub, accept: b.accept }));
export const signNext = (b: NextBody, me: SignKeys): string => b64e(sodium.crypto_sign_detached(nextData(b), me.secret));
export const nextSigned = (b: NextBody, sig: string, device_pub: string): boolean => verify(nextData(b), sig, device_pub);
/** The trusted person's word for a new owner; `admin` is the person whose computer signs the claim (CONTRACT 5.5). */
interface ClaimBody { team: TeamId; claim_id: string; at: { n: number; id: string }; new_owner: string; rescue: { sign_pub: string; box_pub: string; accept: string }; admin: string }
const claimData = (b: ClaimBody): Uint8Array => concat(tag("owner-claim"), canonical({ team: b.team, claim_id: b.claim_id, at: b.at, new_owner: b.new_owner, rescue: b.rescue, admin: b.admin }));
export const signClaim = (b: ClaimBody, trusted: SignKeys): string => b64e(sodium.crypto_sign_detached(claimData(b), trusted.secret));
export const claimSigned = (b: ClaimBody, sig: string, trusted: string): boolean => verify(claimData(b), sig, trusted);

export const randomId = (): string => b64e(sodium.randombytes_buf(16));
export const isId = b32;
