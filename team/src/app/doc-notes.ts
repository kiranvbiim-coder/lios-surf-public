// What is said about a document beside its words: its name, who it is for, what an AI proposes and what became of that. Each is a signed change
// of that document (kinds `meta` and `chat`), sealed like its words. Content that does not fit has no effect (CONTRACT 4.4).
import type { PersonId, Rid } from "../contract.ts";
import type { Edit } from "../live/blocks.ts";
import { isId, isObject, isText, isTime, only, place, type Entry } from "./entry.ts";
import { name as fitsName } from "../core/fields.ts";

export type Meta = { op: "title"; title: string; at: string } | { op: "everyone"; yes: boolean; at: string };
export type Beside = { op: "suggest"; ask: string; say?: string; edits: Edit[]; given: string[]; at: string } | { op: "answered"; suggestion: Rid; took: boolean; at: string };
export const EDITS_MAX = 200, ASK_MAX = 4000, GIVEN_MAX = 20;

const isPlace = (v: unknown) => typeof v === "string" && /^\d{1,16}:\d{1,16}$/.test(v), KINDS = ["p", "h1", "h2", "h3"];
export const isEdit = (v: unknown): v is Edit => isObject(v) && isText(v.put, 100_000) && ("after" in v ? only(v, ["after", "kind", "put"]) && (v.after === "" || isPlace(v.after)) && KINDS.includes(v.kind as string) : only(v, ["block", "was", "put"]) && isPlace(v.block) && isText(v.was, 1_000_000));
export function meta(v: unknown): Meta | null {
  if (!isObject(v) || !isTime(v.at)) return null;
  if (v.op === "title") return only(v, ["op", "title", "at"]) && fitsName(v.title) ? (v as Meta) : null;
  return v.op === "everyone" && only(v, ["op", "yes", "at"]) && typeof v.yes === "boolean" ? (v as Meta) : null;
}
export function beside(v: unknown): Beside | null {
  if (!isObject(v) || !isTime(v.at)) return null;
  if (v.op === "answered") return only(v, ["op", "suggestion", "took", "at"]) && isId(v.suggestion) && typeof v.took === "boolean" ? (v as Beside) : null;
  return v.op === "suggest" && only(v, ["op", "ask", "say", "edits", "given", "at"]) && isText(v.ask, ASK_MAX) && (v.say === undefined || isText(v.say, 100_000)) && Array.isArray(v.edits) && v.edits.length > 0 && v.edits.length <= EDITS_MAX && v.edits.every(isEdit)
    && Array.isArray(v.given) && v.given.length <= GIVEN_MAX && v.given.every((x) => isText(x, 300)) ? (v as Beside) : null;
}

export interface Suggested { id: Rid; asked: PersonId; ai: string; question: string; say?: string; edits: Edit[]; given: string[]; at: string; answer?: { by: PersonId; took: boolean }; unproven?: true }
export interface Notes { title?: string; everyone: boolean; suggested: Suggested[] }
/** `shares`: may this person say who the document is for? Everybody in it can write, and a record of theirs opens it to nobody. `sure`: their computer is confirmed; whoever is not may add a proposal, and answer none. `ai`: the name in the record. */
export function notesOf(list: readonly (Entry & { name?: string; sure: boolean })[], shares: (p: PersonId, n: number | undefined) => boolean): Notes {
  const out: Notes = { everyone: false, suggested: [] }, by = new Map<Rid, Suggested>();
  for (const e of place(list) as (Entry & { name?: string; sure: boolean })[]) {
    if (!e.counts) continue; const m = e.sure ? meta(e.content) : null, b = m ? null : beside(e.content);
    if (m?.op === "title") out.title = m.title; else if (m && shares(e.author, e.n)) out.everyone = m.yes;
    if (b?.op === "suggest" && e.name) { const s: Suggested = { id: e.id, asked: e.author, ai: e.name, question: b.ask, ...(b.say ? { say: b.say } : {}), edits: b.edits, given: b.given, at: b.at, ...(e.sure ? {} : { unproven: true as const }) }; by.set(e.id, s); out.suggested.push(s); }
  }
  // After all proposals: an answer can stand before what it answers while one of the two has no number yet.
  for (const e of place(list) as (Entry & { sure: boolean })[]) { const b = e.counts && e.sure ? beside(e.content) : null; if (b?.op !== "answered") continue; const s = by.get(b.suggestion); if (s) s.answer = { by: e.author, took: b.took }; }
  return out;
}
