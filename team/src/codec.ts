// Reference implementation of CONTRACT section 1 (LTJ-1) and the signing/id rules. Small on purpose; slice 1 builds on it.
import { TAG_PREFIX } from "./contract.ts";

export function b64e(b: Uint8Array): string { return Buffer.from(b).toString("base64url"); }
export function b64d(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("not base64url");
  const out = new Uint8Array(Buffer.from(s, "base64url"));
  if (b64e(out) !== s) throw new Error("non-canonical base64url");
  return out;
}
const enc = new TextEncoder();
function str(s: string): string {
  let o = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c <= 0xdfff) throw new Error("LTJ-1: lone surrogate");
    if (ch === '"') o += '\\"';
    else if (ch === "\\") o += "\\\\";
    else if (c < 0x20) o += "\\u" + c.toString(16).padStart(4, "0");
    else o += ch;
  }
  return o + '"';
}
export function canonicalString(v: unknown): string {
  if (typeof v === "string") return str(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new Error("LTJ-1: integers only, within +-(2^53-1)");
    return String(v === 0 ? 0 : v);
  }
  if (Array.isArray(v)) return "[" + v.map(canonicalString).join(",") + "]";
  if (v && typeof v === "object") {
    const keys = Object.keys(v as object).filter((k) => (v as any)[k] !== undefined);
    for (const k of keys) if (!/^[a-z0-9_]+$/.test(k) && !isIdKey(k)) throw new Error("LTJ-1: bad key " + k);
    keys.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    return "{" + keys.map((k) => str(k) + ":" + canonicalString((v as any)[k])).join(",") + "}";
  }
  throw new Error("LTJ-1: unsupported value (null, float, undefined)");
}
// Maps such as acl.people are keyed by ids (base64url: letters, digits, - and _). Allowed as data keys.
function isIdKey(k: string): boolean { return /^[A-Za-z0-9_-]{22,43}$/.test(k); }
export function canonical(v: unknown): Uint8Array { return enc.encode(canonicalString(v)); }
/** Strict read: refuses any bytes that are not exactly the canonical form of what they say. */
export function parseStrict(bytes: Uint8Array): unknown {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const v = JSON.parse(text);
  if (Buffer.compare(Buffer.from(canonical(v)), Buffer.from(bytes)) !== 0) throw new Error("LTJ-1: not canonical");
  return v;
}
export function tag(purpose: string): Uint8Array { return enc.encode(TAG_PREFIX + purpose + "\n"); }
export function concat(...p: Uint8Array[]): Uint8Array {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0;
  for (const x of p) { o.set(x, i); i += x.length; }
  return o;
}
export function sigdata(rec: { type: string; sig?: string }): Uint8Array {
  const { sig: _s, ...rest } = rec as any;
  return concat(tag(rec.type), canonical(rest));
}
