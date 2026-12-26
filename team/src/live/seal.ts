// What is inside the sealed content of the two kinds of change a live document is made of (CONTRACT 6.4).
import { SESSION_MAX, WITHDRAW_MAX_COUNTER, WITHDRAW_MAX_TARGETS } from "../contract.ts";
import { b64e, canonical, concat, parseStrict } from "../codec.ts";

/**
 * `session`: the number the Yjs client id was made from. `number`: counts the session's changes from 1; without it, deleting a
 * letter, undoing that and deleting it again would give the same bytes twice. `step`: set when one step has more than one change.
 * `over`: set when it went back to an earlier state: the changes, of whoever, that it leaves out, by `overName`.
 */
export interface Typing { session: number; number: number; step?: string; over?: readonly string[]; update: Uint8Array }
/** So many bytes name a change in `over`; and with more than so many of them it says nothing about them. */
const NAME = 12;
export const OVER_MAX = 8000;
const enc = new TextEncoder(), dec = new TextDecoder("utf-8", { fatal: true });

/** 1 | session (2 bytes) | number (4 bytes) | length of step (1 byte) | step | Yjs update. With `over`: 2 | the same | how many (2 bytes) | 12 bytes each | Yjs update. Not JSON: text would grow by a third. */
export function sealTyping(t: Typing): Uint8Array {
  const step = enc.encode(t.step ?? "");
  if (step.length > 64) throw new RangeError("step");
  const over = t.over?.length ? Buffer.concat(t.over.map((x) => Buffer.from(x, "base64url"))) : null; if (over && over.length !== t.over!.length * NAME || (t.over?.length ?? 0) > OVER_MAX) throw new RangeError("over");
  const head = Buffer.alloc(8), many = Buffer.alloc(over ? 2 : 0); if (over) many.writeUInt16BE(t.over!.length);
  head[0] = over ? 2 : 1; head.writeUInt16BE(t.session, 1); head.writeUInt32BE(t.number, 3); head[7] = step.length;
  return over ? concat(head, step, many, over, t.update) : concat(head, step, t.update);
}
export function openTyping(b: Uint8Array): Typing | null {
  const n = b[7];
  if ((b[0] !== 1 && b[0] !== 2) || n === undefined || n > 64 || b.length < 8 + n + 2) return null;
  const head = Buffer.from(b.buffer, b.byteOffset, 8), session = head.readUInt16BE(1), number = head.readUInt32BE(3);
  if (session < 1 || session > SESSION_MAX || number < 1) return null;
  let at = 8 + n; const over: string[] = [];
  if (b[0] === 2) { const many = (b[at]! << 8) | b[at + 1]!; at += 2; if (many < 1 || many > OVER_MAX || b.length < at + many * NAME + 2) return null; for (let i = 0; i < many; i++, at += NAME) over.push(b64e(b.subarray(at, at + NAME))); }
  try { return { session, number, ...(n ? { step: dec.decode(b.subarray(8, 8 + n)) } : {}), ...(over.length ? { over } : {}), update: b.slice(at) }; } catch { return null; }
}

export function sealUndo(undo: Readonly<Record<string, number>>): Uint8Array { return canonical(Object.entries(undo).sort(([a], [b]) => (a < b ? -1 : 1))); }
/** Null when anything in it is outside the rules: such a record has no effect at all. */
export function openUndo(b: Uint8Array): Record<string, number> | null {
  let v: unknown;
  try { v = parseStrict(b); } catch { return null; }
  if (!Array.isArray(v) || v.length < 1 || v.length > WITHDRAW_MAX_TARGETS) return null;
  const out: Record<string, number> = Object.create(null);
  for (const x of v) {
    if (!Array.isArray(x) || x.length !== 2 || typeof x[0] !== "string" || !Number.isInteger(x[1]) || x[1] < 1 || x[1] > WITHDRAW_MAX_COUNTER || x[0] in out) return null;
    out[x[0]] = x[1];
  }
  return out;
}
