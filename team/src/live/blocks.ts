// A document as a list of paragraphs with their words: what an AI is given to read, what history shows, and how a suggested change is written.
// How the paragraphs lie in the live document is said in ui/doc/bind.ts.
import * as Y from "yjs";
import { typeId } from "./rebuild.ts";

/** The name of the document's text inside the Yjs document. */
export const ROOT = "doc";
/** `id` is the same on every computer. `inside`: the lists, quotes and tables it stands in, from the outside. */
export interface Block { id: string; kind: "p" | "h1" | "h2" | "h3"; inside: string[]; text: string }
/** One change of the words of a document. `was`: how that paragraph read when the change was thought of. */
export type Edit = { block: string; was: string; put: string } | { /** "": at the beginning */ after: string; kind: Block["kind"]; put: string };

const textsOf = (e: Y.XmlFragment): Y.XmlText[] => e.toArray().filter((k): k is Y.XmlText => k instanceof Y.XmlText);
const plain = (t: Y.XmlText): string => (t.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
const wordsOf = (e: Y.XmlFragment): string => textsOf(e).map(plain).join("");
function* walk(at: Y.XmlFragment, inside: string[]): Generator<{ e: Y.XmlElement; inside: string[] }> {
  for (const k of at.toArray()) if (k instanceof Y.XmlElement) { if (k.nodeName === "paragraph") yield { e: k, inside }; else yield* walk(k, [...inside, k.nodeName]); }
}
const kindOf = (e: Y.XmlElement): Block["kind"] => { const l = Number(e.getAttribute("level") ?? 0); return l === 1 ? "h1" : l === 2 ? "h2" : l ? "h3" : "p"; };
export const blocksOf = (doc: Y.Doc): Block[] => [...walk(doc.getXmlFragment(ROOT), [])].map(({ e, inside }) => ({ id: typeId(e), kind: kindOf(e), inside, text: wordsOf(e) }));
export const textOf = (blocks: readonly Block[]): string => blocks.map((b) => b.text).join("\n");

/** What differs between two texts, as one stretch, never inside one letter. */
function stretch(a: string, b: string): { from: number; to: number; put: string } {
  let from = 0, end = 0; while (from < a.length && from < b.length && a[from] === b[from]) from++;
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const half = (s: string, i: number) => i > 0 && i < s.length && /[\ud800-\udbff]/.test(s[i - 1]!) && /[\udc00-\udfff]/.test(s[i]!);
  if (half(a, from) || half(b, from)) from--; if (half(a, a.length - end) || half(b, b.length - end)) end--;
  return { from, to: a.length - end, put: b.slice(from, b.length - end) };
}
/** Where the change goes now. Someone may have written in that paragraph since: beside it is fine, in the very same words is not. */
export function placeOf(edit: Extract<Edit, { block: string }>, now: string): { from: number; to: number; put: string } | null {
  const want = stretch(edit.was, edit.put); if (now === edit.was) return want;
  const theirs = stretch(edit.was, now), shift = now.length - edit.was.length;
  if (theirs.to < want.from) return { from: want.from + shift, to: want.to + shift, put: want.put };
  return theirs.from > want.to ? want : null;
}
/** Straight from its id: walking through a long document for each change of a proposal stood still for seconds. */
const find = (doc: Y.Doc, id: string): Y.XmlElement | undefined => {
  const [client, clock] = id.split(":").map(Number) as [number, number], l = doc.store.clients.get(client); if (!l || !(clock < Y.getState(doc.store, client))) return undefined;
  const s = l[Y.findIndexSS(l, clock)], e = s instanceof Y.Item && s.id.clock === clock && !s.deleted && s.content instanceof Y.ContentType ? s.content.type : null; return e instanceof Y.XmlElement && e.nodeName === "paragraph" ? e : undefined;
};
/** The words a change puts in, "" when it only takes some away: by these one knows whether somebody took it. */
export const putOf = (edit: Edit): string => ("after" in edit ? edit.put : stretch(edit.was, edit.put).put);
/** Can it still be done? */
export function fits(doc: Y.Doc, edit: Edit): boolean {
  if ("after" in edit) return edit.after === "" || !!find(doc, edit.after);
  const e = find(doc, edit.block); return !!e && placeOf(edit, wordsOf(e)) !== null;
}
export function write(doc: Y.Doc, edit: Edit): void {
  if ("after" in edit) {
    const p = new Y.XmlElement("paragraph"); if (edit.kind !== "p") p.setAttribute("level", Number(edit.kind[1]) as unknown as string); if (edit.put) p.insert(0, [new Y.XmlText(edit.put)]);
    let at: Y.XmlFragment = doc.getXmlFragment(ROOT); if (edit.after === "") { at.insert(0, [p]); return; }
    let e: Y.XmlElement = find(doc, edit.after)!; while (!(e.parent === at)) e = e.parent as Y.XmlElement; // under a list or a table, not in it
    at.insert(at.toArray().indexOf(e) + 1, [p]); return;
  }
  const e = find(doc, edit.block)!, s = placeOf(edit, wordsOf(e))!, texts = textsOf(e);
  if (!texts.length) { if (s.put) e.insert(0, [new Y.XmlText(s.put)]); return; }
  let at = 0, put = false;
  for (const t of texts) {
    const len = t.length, a = Math.max(s.from - at, 0), b = Math.min(s.to - at, len);
    if (!put && s.from <= at + len) { if (s.put) t.insert(a, s.put); put = true; if (b > a) t.delete(a + s.put.length, b - a); }
    else if (b > a) t.delete(a, b - a);
    at += len;
  }
}
/** Everything of a document once more, to be put into another one. */
export const cloned = (doc: Y.Doc): (Y.XmlElement | Y.XmlText)[] => doc.getXmlFragment(ROOT).toArray().flatMap((k) => (k instanceof Y.XmlElement || k instanceof Y.XmlText ? [k.clone() as Y.XmlElement] : [])); // what is unknown here can't be copied
