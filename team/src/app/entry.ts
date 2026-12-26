// What messages.ts and tasks.ts are given: opened changes of one document with core's verdict on each. Pure functions of the set, no clocks.
import type { DeviceId, PersonId, Rid } from "../contract.ts";
import { parseStrict } from "../codec.ts";

export interface Entry {
  id: Rid; author: PersonId; device: DeviceId; dseq: number;
  n?: number; // its number, once the main computer has given it one
  counts: boolean; // false: refused. It stays in the history and has no effect here.
  content: unknown; ai?: boolean;
}
/** Numbered ones first, by number; then the others, one computer after the other. The same on every computer that holds the same. */
export const byPlace = (a: Entry, b: Entry) => (a.n ?? Infinity) - (b.n ?? Infinity) || (a.device < b.device ? -1 : a.device > b.device ? 1 : a.dseq - b.dseq) || 0;
export const place = (list: readonly Entry[]) => [...list].sort((a, b) => (a.n === undefined && b.n === undefined ? byPlace({ ...a, n: 0 }, { ...b, n: 0 }) : byPlace(a, b)));

export const MAX_TEXT = 100_000, MAX_TITLE = 300;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
export const isIds = (v: unknown, max = 250): v is string[] => Array.isArray(v) && v.length <= max && v.every(isId);
export const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
export const isTime = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(v) && !Number.isNaN(Date.parse(v));
export const only = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** The opened content of a chat or task change; null when it is not one, which then has no effect. */
export function openContent(bytes: Uint8Array): unknown { try { return parseStrict(bytes); } catch { return null; } }
