// The exact fields of every record and message (CONTRACT 1, 4, 5, 10). A check answers "is this value well formed on its own";
// who may do what is decided in state.ts.
import { ASSIGNS_MAX, DROP_MAX, KEEP_MAX, NAME_MAX_CHARS, ORDER_MAX_ITEMS, PERSON_MAX_DEVICES, TEAM_MAX_PEOPLE, WRAPS_MAX } from "../contract.ts";
import { b64d } from "../codec.ts";
import { boxKeyOk, signatureOk, signKeyOk } from "./strict.ts";

export type Check = (v: unknown) => boolean;
export interface Shape { must: Record<string, Check>; may?: Record<string, Check> }

const matches = (r: RegExp): Check => (v) => typeof v === "string" && r.test(v);
/** base64url of exactly 16, 32 or 64 bytes; the last character may not carry stray bits. */
export const b16 = matches(/^[A-Za-z0-9_-]{21}[AQgw]$/);
export const b32 = matches(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const sigForm = matches(/^[A-Za-z0-9_-]{85}[AQgw]$/);
export const b64sig: Check = (v) => sigForm(v) && signatureOk(v as string);
export const signKey: Check = (v) => b32(v) && signKeyOk(v as string);
export const boxKey: Check = (v) => b32(v) && boxKeyOk(v as string);
/** base64url of at least `min` bytes. */
export const bytes = (min: number): Check => (v) => {
  if (typeof v !== "string" || v.length * 3 < min * 4) return false;
  try { b64d(v); return true; } catch { return false; }
};
export const text: Check = (v) => typeof v === "string";
/**
 * Characters no name may hold: controls, invisible ones, and those that turn the direction. A fixed list, on purpose: a rule that asks the
 * runtime's Unicode tables would be judged differently by two versions, and then two computers would disagree about who is in the team.
 */
const HIDDEN: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f], [0x007f, 0x009f], [0x00ad, 0x00ad], [0x034f, 0x034f], [0x061c, 0x061c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f],
  [0x200b, 0x200b], [0x200e, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfffb],
  [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
];
export const name: Check = (v) => {
  if (typeof v !== "string" || v.length > 2 * NAME_MAX_CHARS) return false;
  const points = [...v].map((c) => c.codePointAt(0)!);
  return points.length > 0 && points.length <= NAME_MAX_CHARS && !points.some((c) => HIDDEN.some(([lo, hi]) => c >= lo && c <= hi));
};
export const from = (min: number): Check => (v) => Number.isSafeInteger(v) && (v as number) >= min;
export const oneOf = (...all: string[]): Check => (v) => typeof v === "string" && all.includes(v);
export const list = (each: Check, min = 0, max = Infinity): Check => (v) => Array.isArray(v) && v.length >= min && v.length <= max && Array.from(v).every(each); // Array.from: `every` steps over a missing entry
export const mapOf = (key: Check, value: Check, max = Infinity): Check => (v) => isObject(v) && Object.keys(v).length <= max && Object.entries(v).every(([k, x]) => key(k) && value(x));
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function fits(v: unknown, shape: Shape): v is Record<string, unknown> {
  if (!isObject(v)) return false;
  for (const k of Object.keys(shape.must)) if (!Object.hasOwn(v, k) || !shape.must[k]!(v[k])) return false;
  for (const k of Object.keys(v)) {
    if (Object.hasOwn(shape.must, k)) continue;
    if (!shape.may || !Object.hasOwn(shape.may, k) || !shape.may[k]!(v[k])) return false;
  }
  return true;
}
export const object = (must: Record<string, Check>, may?: Record<string, Check>): Check => (v) => fits(v, { must, may });

export const scope: Check = (v) => v === "team" || b16(v);
const level = oneOf("view", "comment", "edit");
export const head = object({ dseq: from(1), id: b32 });
export const place = object({ n: from(0), id: b32 });
const upto = mapOf(scope, mapOf(b32, head));
export const deviceKeys = object({ device: b32, sign_pub: signKey, box_pub: boxKey });
export const newDevice = object({ device: b32, sign_pub: signKey, box_pub: boxKey, accept: b64sig });
const wraps = list(object({ to: b32, sealed: bytes(48) }), 0, WRAPS_MAX);
const assigns = list(b32, 0, ASSIGNS_MAX);
const drops = list(object({ sign_pub: signKey, assigns }), 0, DROP_MAX);
const rekey = object(
  { epoch: from(1), kid: b16, wraps, prev: object({ kid: b16, ct: bytes(72) }) },
  { recovery_wraps: wraps });
const rescue = object({ sign_pub: signKey, box_pub: boxKey, accept: b64sig });
const acl = object({ default: level, people: mapOf(b32, level, TEAM_MAX_PEOPLE) });
const keep = list(b32, 0, KEEP_MAX);
const memberRole = oneOf("member", "admin");

const COMMON = { v: from(1), type: text, sig: b64sig };
/** Most changes of the owner that one start may name. */
const CHANGES_MAX = 20;
const signed = (must: Record<string, Check>, may?: Record<string, Check>): Shape => ({ must: { ...COMMON, team: b32, device: b32, last: b32, ...must }, may });

export const RECORD_FIELDS: Record<string, Shape> = {
  team_genesis: { must: { ...COMMON, name,
    owner: object({ person: b32, name, device: b32, sign_pub: signKey, box_pub: boxKey }),
    recovery: object({ person: b32, sign_pub: signKey, box_pub: boxKey }),
    epoch1: object({ kid: b16, wraps, recovery_wraps: wraps }), keeper: b32 } },
  change: signed({ doc: b16, author: b32, scope, dseq: from(1), dprev: b32, epoch: from(1), kid: b16,
    kind: oneOf("yjs", "chat", "task", "approval", "official", "snapshot", "meta", "withdraw"), ct: bytes(40) }, { ai: object({ name }) }),
  order: { must: { ...COMMON, team: b32, keeper: b32, term: from(1), n: from(1), prev: b32,
    items: list(object({ id: b32, scope }), 1, ORDER_MAX_ITEMS) } },
  recovery_set: signed({ add: list(object({ person: b32, sign_pub: signKey, box_pub: boxKey, accept: b64sig, rescue_sig: b64sig }), 0, DROP_MAX), drop: drops, recovery_wraps: wraps }),
  invite: signed({ invite_id: b16, role: memberRole, invite_pub: signKey }, { for: b32 }),
  invite_revoke: signed({ invite_id: b16 }),
  member_add: signed({ person: b32, name, devices: list(newDevice, 1, 1), role: memberRole, invite_id: b16, join_proof: b64sig, wraps }),
  device_add: signed({ person: b32, new_device: newDevice, wraps }, { invite_id: b16, join_proof: b64sig }),
  device_retire: signed({ old_device: b32, upto }, { keep, stay: list(b32, 0, WRAPS_MAX), assigns }),
  member_remove: signed({ person: b32, upto, rekey }, { keep, stay: list(b32, 0, WRAPS_MAX), drop: drops }),
  member_leave: signed({ upto }, { keep, drop: drops }),
  role_set: signed({ person: b32, role: memberRole }),
  scope_create: signed({ scope: b16, salt: b16, skind: oneOf("group", "project", "chat"), members: list(b32, 1, TEAM_MAX_PEOPLE), kid: b16, wraps }),
  scope_add: signed({ scope: b16, person: b32, wraps }),
  scope_remove: signed({ scope: b16, person: b32, upto, rekey }, { keep }),
  scope_leave: signed({ scope: b16, person: b32, upto }, { keep }),
  rekey: signed({ scope, rekey, upto }, { keep }),
  key_grant: signed({ scope, epoch: from(1), kid: b16, wraps }),
  doc_create: signed({ doc: b16, salt: b16, dkind: oneOf("doc", "sheet", "deck", "table", "board", "channel", "chat", "project"), scope, acl, title_ct: bytes(40) }),
  acl_set: signed({ doc: b16, scope, acl, upto }),
  keeper_assign: signed({ term: from(2), keeper: b32 }, { recovery: signKey }),
  owner_return: signed({ turn: from(1), person: b32, new_device: newDevice, recovery: signKey, wraps, rekey,
    retire: list(object({ old_device: b32, upto, assigns }, { keep }), 0, PERSON_MAX_DEVICES * 4) }, { stay: list(b32, 0, WRAPS_MAX) }),
  rescue_replace: signed({ turn: from(1), recovery: signKey, next: rescue, assigns, recovery_wraps: wraps }),
  owner_claim: signed({ claim_id: b16, at: place, new_owner: b32, trusted: signKey, trusted_sig: b64sig, rescue }),
  owner_stop: signed({ claim: b32 }, { recovery: signKey }),
  claim_seen: signed({ claim: b32 }),
  owner_change: signed({ claim: b32, assigns }),
  device_confirm: signed({ person: b32, device_id: b32 }, { scope }),
  standby_set: signed({ standby: b32 }),
  term_start: signed({ term: from(2), keeper: b32, cut: place }, { changes: list(place, 1, CHANGES_MAX) }),
};
