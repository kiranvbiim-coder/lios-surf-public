// The border between a shared document and an AI. The AI is a plain function given from outside; what goes in is made only here, out of what
// EVERYBODY in the document may read anyway, and of what the asker puts in by hand. What comes out is a proposal: it changes nothing.
import type { PersonId, ScopeId } from "../contract.ts";
import { isObject, isText } from "./entry.ts";
import { EDITS_MAX } from "./doc-notes.ts";
import type { Block, Edit } from "../live/blocks.ts";

/** A line break inside a paragraph is this one letter in the document, and an ordinary one for the AI. */
const BREAK = "\u2028";
export interface Paragraph { n: number; kind: Block["kind"]; inside: readonly string[]; text: string }
export interface Given { from: "conversation" | "document" | "by hand"; label: string; text: string }
/** All an AI is ever told. No ids and nothing about who asks; names of people only where a conversation is given, before what they said. */
export interface AiAsk { readonly question: string; readonly title: string; readonly paragraphs: readonly Paragraph[]; readonly part?: number; readonly given: readonly Given[]; readonly stop: AbortSignal }
/** `paragraph`: how it shall read. `after`: a new one under that number; 0: at the beginning. Neither: only words for the asker. */
export interface AiAnswer { say?: string; edits?: readonly ({ paragraph: number; put: string } | { after: number; kind?: Block["kind"]; put: string })[] }
export interface Ai { readonly name: string; answer(ask: AiAsk): Promise<AiAnswer> }

/** People of a place now, and whether whoever joins the team later can read it too. */
export interface Readers { scope: ScopeId; people: readonly PersonId[] }
/** Who in the document can't read the source. Empty: everybody can. The whole team also means those who are not here yet, so for it only what belongs to the whole team will do. */
export function cannotRead(doc: Readers, source: Readers): PersonId[] | "newcomers" {
  if (source.scope === "team" || source.scope === doc.scope) return [];
  const out = doc.people.filter((p) => !source.people.includes(p)); return out.length || doc.scope !== "team" ? out : "newcomers";
}
export interface Source extends Given { readers: Readers }

/** The one place where something becomes words for an AI. Throws, and nothing is sent, if one of the sources is not for everybody here. */
export function askOf(doc: Readers & { title: string; blocks: readonly Block[] }, q: { question: string; part?: string; by_hand?: readonly { label: string; text: string }[] }, sources: readonly Source[], stop: AbortSignal, refuse: (s: Source, who: PersonId[] | "newcomers") => Error): AiAsk {
  for (const s of sources) { const who = cannotRead(doc, s.readers); if (who === "newcomers" || who.length) throw refuse(s, who); }
  const at = q.part === undefined ? -1 : doc.blocks.findIndex((b) => b.id === q.part);
  return Object.freeze({
    question: q.question, title: doc.title, paragraphs: doc.blocks.map((b, i) => ({ n: i + 1, kind: b.kind, inside: b.inside, text: b.text.replaceAll(BREAK, "\n") })), ...(at < 0 ? {} : { part: at + 1 }), stop,
    given: [...sources.map(({ from, label, text }) => ({ from, label, text })), ...(q.by_hand ?? []).map(({ label, text }) => ({ from: "by hand" as const, label, text }))],
  });
}
/** Half an emoji can not be stored. */
const whole = (s: string) => s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");
/** What the AI said, as changes of the document it was shown. Numbers that do not exist and paragraphs that stay as they are fall away. */
export function editsOf(a: unknown, blocks: readonly Block[]): { say?: string; edits: Edit[] } {
  if (!isObject(a)) return { edits: [] };
  const edits: Edit[] = [], done = new Set<number>(), clean = (s: string) => whole(s).replace(/\r\n?|\n/g, BREAK);
  for (const e of Array.isArray(a.edits) ? a.edits.slice(0, EDITS_MAX) : []) {
    if (!isObject(e) || !isText(e.put, 100_000)) continue; const put = clean(e.put);
    if (Number.isInteger(e.paragraph)) { const n = e.paragraph as number, b = blocks[n - 1]; if (b && b.text !== put && !done.has(n)) { done.add(n); edits.push({ block: b.id, was: b.text, put }); } }
    else if (Number.isInteger(e.after) && put && (e.after === 0 || blocks[(e.after as number) - 1])) edits.push({ after: e.after === 0 ? "" : blocks[(e.after as number) - 1]!.id, kind: ["h1", "h2", "h3"].includes(e.kind as string) ? (e.kind as Block["kind"]) : "p", put });
  }
  return { ...(isText(a.say, 100_000) && a.say.trim() ? { say: whole(a.say) } : {}), edits };
}
