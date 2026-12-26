// The keys of this computer as plain values, for the Keychain (over the pipe) and for the proof's file.
import { b64d, b64e } from "../codec.ts";
import { Secret, type Identity } from "../core/records.ts";
import type { Keys } from "../core/writer.ts";

export type PackedIdentity = { id: string; sign: [string, string]; box: [string, string] };
/** The number of this form. It goes up with every field that an older LiOS must not lose: an older one opens nothing newer, so it never saves over it. */
export const KEYS_FORM = 1, NEWER = "Your team's data was made by a newer LiOS. Update LiOS to open it.";
export interface PackedKeys { form: number; now: PackedIdentity; next?: PackedIdentity; old: PackedIdentity[]; /** how a restored or copied computer is noticed (core/mark.ts): no secret, but it belongs beside the keys */ mark?: Keys["mark"]; /** the owner's rescue key, only until its person has kept it elsewhere: until then a crash or a closed window may not lose it, for no other can ever be made */ rescue?: string }
/** What lies in the Keychain for a team: the keys the core works with, and what only waits there. */
export type KeptKeys = Keys & { rescue?: string };
export const packIdentity = (i: Identity): PackedIdentity => ({ id: i.id, sign: [i.sign.pub, b64e(i.sign.secret)], box: [i.box.pub, b64e(i.box.secret)] });
export const unpackIdentity = (p: PackedIdentity): Identity => ({ id: p.id, sign: { pub: p.sign[0], secret: new Secret(b64d(p.sign[1])) }, box: { pub: p.box[0], secret: new Secret(b64d(p.box[1])) } });
export const packKeys = (k: KeptKeys): PackedKeys => ({ form: KEYS_FORM, now: packIdentity(k.now), old: k.old.map(packIdentity), ...(k.next ? { next: packIdentity(k.next) } : {}), ...(k.mark ? { mark: k.mark } : {}), ...(k.rescue ? { rescue: k.rescue } : {}) });
export function unpackKeys(k: PackedKeys): KeptKeys {
  if (!(k.form <= KEYS_FORM)) throw new Error(NEWER);
  return { now: unpackIdentity(k.now), old: k.old.map(unpackIdentity), ...(k.next ? { next: unpackIdentity(k.next) } : {}), ...(k.mark ? { mark: k.mark } : {}), ...(k.rescue ? { rescue: k.rescue } : {}) };
}
/** The rescue key as it is kept on paper or in a password store. Line breaks and spaces do no harm. */
export const RESCUE = "lios-rescue1.";
export const rescueText = (k: Identity): string => `${RESCUE}${b64e(new TextEncoder().encode(JSON.stringify(packIdentity(k))))}`;
export function readRescue(t: string): { text: string; key: Identity } | null {
  const all = t.replace(/\s+/g, ""), at = all.indexOf(RESCUE); if (at < 0) return null;
  try { const text = RESCUE + /^[A-Za-z0-9_-]*/.exec(all.slice(at + RESCUE.length))![0]; return { text, key: unpackIdentity(JSON.parse(new TextDecoder().decode(b64d(text.slice(RESCUE.length)))) as PackedIdentity) }; } catch { return null; }
}
