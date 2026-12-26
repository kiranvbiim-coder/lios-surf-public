// One strict check for keys and signatures (CONTRACT 1), so that no two implementations ever disagree about the same bytes.
import sodium from "libsodium-wrappers";
import { b64d } from "../codec.ts";

await sodium.ready;
const hex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
/** All numbers here are little-endian, as in the keys. */
const P = hex("edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f"), L = hex("edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010");
const SMALL_BOX = ["0000000000000000000000000000000000000000000000000000000000000000", "0100000000000000000000000000000000000000000000000000000000000000",
  "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800", "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f"].map((s) => Buffer.from(s, "hex"));
const less = (a: Uint8Array, b: Uint8Array): boolean => { for (let i = 31; i >= 0; i--) if (a[i] !== b[i]) return a[i]! < b[i]!; return false; };

/** The one way to write a point: y below the field's size, and no sign on the two points where x is 0. */
function canonicalPoint(b: Uint8Array): boolean {
  const y = b.slice(); y[31]! &= 127;
  return less(y, P) && !(b[31]! & 128 && (Buffer.compare(y, SMALL_BOX[1]!) === 0 || Buffer.compare(y, SMALL_BOX[4]!) === 0));
}
const known = new Map<string, boolean>(); // the same few keys come again in every record
const once = (kind: string, s: string, f: (b: Uint8Array) => boolean): boolean => {
  const key = kind + s;
  let ok = known.get(key);
  if (ok === undefined) { ok = f(b64d(s)); if (known.size > 20_000) known.clear(); known.set(key, ok); }
  return ok;
};
/** Canonical, on the curve, in the group of prime order, and not its identity. libsodium's conversion refuses everything but the first. */
export const signKeyOk = (s: string): boolean => once("s", s, (b) => {
  if (!canonicalPoint(b)) return false;
  try { return (sodium as unknown as { crypto_sign_ed25519_pk_to_curve25519: (k: Uint8Array) => Uint8Array }).crypto_sign_ed25519_pk_to_curve25519(b).length === 32; } catch { return false; }
});
/** Below 2^255-19, the top bit clear, and none of the five numbers with which every shared secret would be zero. */
export const boxKeyOk = (s: string): boolean => once("b", s, (b) => less(b, P) && !SMALL_BOX.some((x) => Buffer.compare(x, b) === 0));
export function signatureOk(s: string): boolean { const b = b64d(s); return canonicalPoint(b.subarray(0, 32)) && less(b.subarray(32), L); }
