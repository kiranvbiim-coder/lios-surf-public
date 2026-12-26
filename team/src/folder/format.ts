// One file of the shared folder: bytes in, bytes out. Longer than 80 lines because sealing and opening have to be read side by side.
//
//   "LTS1" | hint 16 | u16 n | n x 80: the team key, sealed to each computer | nonce 24 | sealed with the team key:
//     u32 length | head (canonical JSON, signed by the writer) | parts | zeros
//   part: u32 count | count x (u32 length | bytes) | zeros. The first entry is the writer's note, the others are records.
//   A private part is sealed again with a key of its own; `locks` in the head say who can open that one.
//
// A `hint` is a hash of a key and a word. Whoever has the key sees at once that it fits; nobody else learns anything from it.
import sodium from "libsodium-wrappers";
import type { DeviceId, TeamId } from "../contract.ts";
import { b64d, b64e, canonical, concat, parseStrict, tag } from "../codec.ts";
import { createHash } from "node:crypto";
import { rounded } from "./names.ts";
import type { BoxPair, Key } from "./types.ts";

await sodium.ready;

export interface Lock { id: string; by?: { hint: string; ct: string }; to: { hint: string; box: string }[] }
export interface Head {
  v: 1; at: number; sign_pub: string;
  /** The writer's file before this one (0: it knows of none), and the highest file it has read of each other computer. Only a hint that such a file exists. */
  prev: number; seen: Record<DeviceId, number>;
  /** Files of the writer that are lost; what was in them is written again. */
  gone: number[];
  /** Files, by writer, that this computer waits for in vain; that others waited for and whose records are written again; and that it cannot write again (damage.ts). */
  bad?: Record<DeviceId, number[]>; again?: Record<DeviceId, number[]>; cannot?: Record<DeviceId, number[]>;
  /** Only in a pack: exactly the files that are in it. */
  holds?: number[];
  /** Older team keys under the one that seals this file. */
  links: { kid: string; ct: string }[];
  locks: Lock[];
  parts: { size: number; lock?: string }[];
  sum: string; sig: string;
}
export interface Part { lock?: Key; note: Uint8Array; records: Uint8Array[] }
export interface Draft { team: TeamId; name: string; key: Key; door: string[]; head: Omit<Head, "v" | "parts" | "sum" | "sig">; parts: Part[]; sign(data: Uint8Array): string; least?: number }
export type Opened = { state: "damaged" } | { state: "closed"; hint: string } | { state: "open"; key: Key; /** the entry of the door that gave the key */ door?: Uint8Array; head: Head; parts: { lock?: string; bytes: Uint8Array }[] };

const MAGIC = new TextEncoder().encode("LTS1"), BOX = 80, NONCE = 24, FRONT = 22, TAG = 16;
export const LEAST = 4096, DOOR_LEAST = 8, DOOR_MOST = 2048;
/** More of anything than LiOS itself ever writes makes the file a damaged one, before any of it is looked at. `scopes`: private chats in one file; `handed`: keys handed over in one. */
export const MOST = { head: 16 << 20, records: 1 << 17, links: 4096, locks: 1 << 16, to: 4096, boxes: 1 << 18, parts: 1 << 16, seen: 1000, files: 1000, holds: 10_000, scopes: 500, handed: 250 };
const aead = (plain: Uint8Array, aad: Uint8Array, key: Uint8Array) => { const nonce = sodium.randombytes_buf(NONCE); return concat(nonce, sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, aad, null, nonce, key)); };
const unseal = (b: Uint8Array, aad: Uint8Array, key: Uint8Array): Uint8Array | null => { try { return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b.subarray(NONCE), aad, b.subarray(0, NONCE), key); } catch { return null; } };
export const sha = (...p: Uint8Array[]): Uint8Array => { const h = createHash("sha256"); for (const x of p) h.update(x); return new Uint8Array(h.digest()); };
export const kidOf = (key: Uint8Array): string => b64e(sha(tag("kid"), key).subarray(0, 16));
export const ridOf = (record: Uint8Array): Uint8Array => sha(tag("rid"), record);
export const hint = (key: Uint8Array, word: string): string => b64e(sha(tag("hint"), key, new TextEncoder().encode(word)).subarray(0, 16));
export const newKey = (): Key => { const key = sodium.randombytes_buf(32); return { kid: kidOf(key), key }; };

export const boxTo = (key: Uint8Array, box_pub: string): Uint8Array => sodium.crypto_box_seal(key, b64d(box_pub));
export function unbox(sealed: Uint8Array, mine: BoxPair[]): Key | null {
  for (const b of mine) try { const key = sodium.crypto_box_seal_open(sealed, b64d(b.pub), b.secret); if (key.length === 32) return { kid: kidOf(key), key }; } catch { /* not for this one */ }
  return null;
}
const underAad = (team: TeamId, kid: string, what: "link" | "lock") => concat(tag(what), canonical({ team, kid }));
/** One key locked under another. */
export const lockUnder = (team: TeamId, key: Key, under: Key, what: "link" | "lock"): string => b64e(aead(key.key, underAad(team, key.kid, what), under.key));
export function unlockUnder(team: TeamId, kid: string, ct: string, under: Key, what: "link" | "lock"): Key | null {
  try { const key = unseal(b64d(ct), underAad(team, kid, what), under.key); return key && kidOf(key) === kid ? { kid, key } : null; } catch { return null; }
}

const u32 = (n: number): Uint8Array => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
const packed = (p: Part): Uint8Array => concat(u32(p.records.length + 1), ...[p.note, ...p.records].flatMap((r) => [u32(r.length), r]));
const zeros = (b: Uint8Array, to: number): Uint8Array => { const o = new Uint8Array(to); o.set(b); return o; };
const partAad = (team: TeamId, name: string, lock: string) => concat(tag("part"), canonical({ team, name, lock }));
/** null: not what it should be. */
export function unpack(b: Uint8Array): { note: Uint8Array; records: Uint8Array[] } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out: Uint8Array[] = [];
  if (b.length < 8) return null;
  let at = 4; const count = v.getUint32(0); if (count > MOST.records || count * 4 > b.length) return null;
  for (let left = count; left > 0; left--) {
    if (at + 4 > b.length) return null;
    const n = v.getUint32(at);
    if ((at += 4) + n > b.length || (!n && out.length)) return null; // no record is empty
    out.push(b.subarray(at, at += n));
  }
  return out.length ? { note: out[0]!, records: out.slice(1) } : null;
}
export const openPart = (team: TeamId, name: string, lock: Key, bytes: Uint8Array) => { const p = unseal(bytes, partAad(team, name, lock.kid), lock.key); return p && unpack(p); };

export function sealFile(d: Draft): Uint8Array {
  const { team, name, key } = d;
  const parts = d.parts.map((p) => { const b = packed(p); return p.lock ? { lock: p.lock.kid, bytes: aead(zeros(b, rounded(b.length, 512)), partAad(team, name, p.lock.kid), p.lock.key) } : { bytes: b }; });
  const body = concat(...parts.map((p) => p.bytes));
  const unsigned = { v: 1 as const, ...d.head, parts: parts.map((p) => ({ size: p.bytes.length, ...(p.lock ? { lock: p.lock } : {}) })), sum: b64e(sha(body)) };
  const head = canonical({ ...unsigned, sig: d.sign(concat(tag("file"), canonical({ ...unsigned, team, name }))) });
  // The door is filled up with entries for nobody, so it does not count the computers.
  let n = d.door.length ? DOOR_LEAST : 0;
  while (n < d.door.length) n *= 2;
  const door = Array.from({ length: n }, (_, i) => boxTo(key.key, d.door[i] ?? b64e(sodium.crypto_box_keypair().publicKey)));
  for (let i = n - 1; i > 0; i--) { const j = sodium.randombytes_uniform(i + 1); [door[i], door[j]] = [door[j]!, door[i]!]; }
  const front = concat(MAGIC, b64d(hint(key.key, name)), new Uint8Array([n >> 8, n & 255]), ...door), used = 4 + head.length + body.length, around = front.length + NONCE + TAG;
  return concat(front, aead(zeros(concat(u32(head.length), head, body), rounded(used + around, d.least ?? LEAST) - around), concat(tag("file"), canonical({ team, name }), front), key.key));
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const text = (v: unknown): v is string => typeof v === "string";
const all = (v: unknown, most: number, f: (x: Record<string, unknown>) => boolean): boolean => Array.isArray(v) && v.length <= most && v.every((x) => isObject(x) && f(x));
const counts = (v: unknown, most: number): boolean => Array.isArray(v) && v.length <= most && v.every(count);
const lists = (v: unknown): boolean => v === undefined || (isObject(v) && Object.keys(v).length <= MOST.seen && Object.values(v).every((x) => counts(x, MOST.files)));
function isHead(v: unknown): v is Head {
  return isObject(v) && v.v === 1 && lists(v.bad) && lists(v.again) && lists(v.cannot) && count(v.at) && count(v.prev) && (v.holds === undefined || counts(v.holds, MOST.holds)) && text(v.sign_pub) && text(v.sum) && text(v.sig) && isObject(v.seen) && Object.keys(v.seen).length <= MOST.seen && Object.values(v.seen).every(count) && counts(v.gone, MOST.files)
    && all(v.links, MOST.links, (l) => text(l.kid) && text(l.ct)) && all(v.parts, MOST.parts, (p) => count(p.size) && (p.lock === undefined || text(p.lock)))
    && all(v.locks, MOST.locks, (l) => text(l.id) && (l.by === undefined || (isObject(l.by) && text(l.by.hint) && text(l.by.ct))) && all(l.to, MOST.to, (t) => text(t.hint) && text(t.box))) && (v.locks as Lock[]).reduce((n, l) => n + l.to.length, 0) <= MOST.boxes;
}

/** Which key opens this file? The start of the file is enough. `short`: more bytes are needed to say. If no key held fits, the door is tried with `mine`. */
export function whose(bytes: Uint8Array, name: string, keys: Iterable<Key>, mine: BoxPair[]): { key: Key; door?: Uint8Array } | { hint: string } | "damaged" | "short" {
  if (MAGIC.some((x, i) => i < bytes.length && bytes[i] !== x)) return "damaged";
  if (bytes.length < FRONT) return "short";
  const said = b64e(bytes.subarray(4, 20)), n = (bytes[20]! << 8) | bytes[21]!;
  if (n > DOOR_MOST) return "damaged";
  for (const k of keys) if (hint(k.key, name) === said) return { key: k };
  if (bytes.length < FRONT + n * BOX) return "short";
  for (let i = 0; i < n; i++) { const door = bytes.subarray(FRONT + i * BOX, FRONT + (i + 1) * BOX), k = unbox(door, mine); if (k && hint(k.key, name) === said) return { key: k, door }; }
  return { hint: said };
}

/** What comes out is signed by the computer in the name, and nothing more is known about it. */
export function openFile(bytes: Uint8Array, at: { team: TeamId; name: string; device: DeviceId }, keys: Iterable<Key>, mine: BoxPair[]): Opened {
  const w = whose(bytes, at.name, keys, mine);
  if (typeof w === "string") return { state: "damaged" };
  if ("hint" in w) return { state: "closed", hint: w.hint };
  const { key } = w, end = FRONT + ((bytes[20]! << 8) | bytes[21]!) * BOX;
  const plain = unseal(bytes.subarray(end), concat(tag("file"), canonical({ team: at.team, name: at.name }), bytes.subarray(0, end)), key.key);
  if (!plain || plain.length < 4) return { state: "damaged" };
  try {
    const size = new DataView(plain.buffer, plain.byteOffset).getUint32(0), head = size > MOST.head ? null : parseStrict(plain.subarray(4, 4 + size));
    if (!isHead(head) || b64e(sha(tag("device"), b64d(head.sign_pub))) !== at.device) return { state: "damaged" };
    const { sig, ...rest } = head, total = head.parts.reduce((s, p) => s + p.size, 0), body = plain.subarray(4 + size, 4 + size + total);
    if (body.length !== total || b64e(sha(body)) !== head.sum || !sodium.crypto_sign_verify_detached(b64d(sig), concat(tag("file"), canonical({ ...rest, team: at.team, name: at.name })), b64d(head.sign_pub))) return { state: "damaged" };
    let from = 0;
    return { state: "open", ...w, head, parts: head.parts.map((p) => ({ ...(p.lock !== undefined ? { lock: p.lock } : {}), bytes: body.subarray(from, from += p.size) })) };
  } catch { return { state: "damaged" }; }
}
