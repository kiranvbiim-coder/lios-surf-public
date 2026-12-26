// The short code two people compare when someone joins: the method of Matrix SAS verification (m.sas.v1, curve25519-hkdf-sha256, decimal;
// client-server specification v1.20). Nothing here is ours except the names that go in (CONTRACT 5.3). A Rust library takes this place later.
import { hkdfSync } from "node:crypto";
import sodium from "libsodium-wrappers";
import type { Message } from "../contract.ts";
import { b64d, b64e, canonical, concat, tag } from "../codec.ts";
import { Secret, sha256, type BoxKeys } from "./records.ts";

export type Join = Extract<Message, { t: "join" }>;
export const freshKey = (): BoxKeys => { const k = sodium.crypto_box_keypair(); return { pub: b64e(k.publicKey), secret: new Secret(k.privateKey) }; };
/** Sent before the key itself, so that whoever stands between cannot choose a key to fit the numbers. */
export const commitTo = (pub: string, join: Join): string => b64e(sha256(tag("sas-commit"), b64d(pub), canonical(join)));

/** Three numbers of four digits, or null if the other key is not a usable one. */
export function numbers(join: Join, inviter: { device: string; key: string }, joinerKey: string, mine: Secret, other: string): string | null {
  let shared: Uint8Array;
  try { shared = sodium.crypto_scalarmult(mine, b64d(other)); } catch { return null; }
  const info = concat(tag("sas"), canonical({ team: join.team, invite_id: join.invite_id, join_id: b64e(sha256(canonical(join))),
    inviter_device: inviter.device, inviter_key: inviter.key, joiner_device: join.devices[0]!.device, joiner_key: joinerKey }));
  const b = new Uint8Array(hkdfSync("sha256", shared, new Uint8Array(0), info, 5));
  return [(b[0]! << 5) | (b[1]! >> 3), ((b[1]! & 7) << 10) | (b[2]! << 2) | (b[3]! >> 6), ((b[3]! & 63) << 7) | (b[4]! >> 1)].map((n) => n + 1000).join(" ");
}
