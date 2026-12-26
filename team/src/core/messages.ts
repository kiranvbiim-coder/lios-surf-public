// The exact fields and limits of every message (CONTRACT 10), checked before anything else looks at it.
import { PRESENCE_MAX_BYTES, WANT_MAX_IDS, WANT_MAX_POSITIONS, WANT_MAX_SEQS, type Message } from "../contract.ts";
import { b16, b32, b64sig, boxKey, bytes, from, head, isObject, list, mapOf, name, newDevice, object, oneOf, scope, signKey, text, type Check } from "./fields.ts";

const heads = object({ orders: object({ term: from(0), n: from(0), id: b32 }), seqs: mapOf(scope, mapOf(b32, head)), loose: list(b32) });
const short: Check = (v) => text(v) && (v as string).length <= 200;
const pair: Check = (v) => Array.isArray(v) && v.length === 2 && Array.from(v).every(from(1));
/** How many keys a computer may say at once that it cannot open. */
export const LACKS_MAX = 100;
const t = text;
const IS: Record<string, Check> = {
  hello: object({ t, team: b32, device: b32, term: from(0), heads }),
  have: object({ t, heads }, { lacks: list(object({ scope, kid: b16 }), 0, LACKS_MAX) }),
  want: object({ t }, { positions: list(pair, 0, WANT_MAX_POSITIONS), seqs: list(object({ scope, device: b32, from: from(1), to: from(1) }), 0, WANT_MAX_SEQS), ids: list(b32, 0, WANT_MAX_IDS) }),
  records: object({ t, list: list(isObject) }), // each one is read on its own
  presence: object({ t, scope, doc: b16, device: b32, kid: b16, ct: (v) => bytes(40)(v) && (v as string).length * 3 <= PRESENCE_MAX_BYTES * 4 + 4, sig: b64sig }),
  join: object({ t, team: b32, invite_id: b16, person: b32, name, devices: list(newDevice, 1, 1), join_proof: b64sig }),
  "sas commit": object({ t, step: oneOf("commit"), commit: b32 }), "sas key": object({ t, step: oneOf("key"), key: boxKey }),
  join_status: object({ t, status: oneOf("waiting", "refused") }),
  return: object({ t, team: b32, recovery: signKey, devices: list(newDevice, 1, 1), to: b32, sig: b64sig }),
  ping: object({ t }), pong: object({ t }), bye: object({ t, reason: short }),
};
export function isMessage(m: unknown): m is Message {
  if (!isObject(m) || typeof m.t !== "string") return false;
  const kind = m.t === "sas" ? `sas ${m.step}` : m.t;
  return Object.hasOwn(IS, kind) && IS[kind]!(m);
}
