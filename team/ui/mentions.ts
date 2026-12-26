// Which "@Name" is being typed and which are in a text. From LiOS Company messagesClient.ts (PROVENANCE.md).
// Changed: a name counts only when it ends there, so "@Ravindra" no longer calls Ravi; the longest name wins; names may contain a space while typing.
import type { Person, PersonId } from "./source.ts";

/** The text after the last "@" before the caret while it can still be a name; null otherwise. */
export function mentionQueryAt(text: string, caret: number): string | null {
  const before = text.slice(0, caret), at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/[\s(]/.test(before[at - 1]!))) return null;
  const query = before.slice(at + 1);
  return /^(?!\s)[^\n@]{0,40}$/.test(query) ? query : null;
}

export interface Piece { text: string; person?: PersonId; link?: string }
const LETTER = /[\p{L}\p{M}\p{N}_]/u;

/** Cuts a text into words, links and names. Only http and https become links. */
export function pieces(text: string, people: readonly Pick<Person, "id" | "name">[]): Piece[] {
  const byLength = [...people].sort((a, b) => b.name.length - a.name.length), out: Piece[] = [];
  let plain = 0;
  const push = (from: number, to: number, piece: Omit<Piece, "text">) => { if (from > plain) out.push({ text: text.slice(plain, from) }); out.push({ text: text.slice(from, to), ...piece }); plain = to; };
  for (let i = 0; i < text.length; i++) {
    if (i < plain) continue;
    if (text[i] === "@" && (i === 0 || !LETTER.test(text[i - 1]!))) {
      const p = byLength.find((x) => text.startsWith(x.name, i + 1) && !LETTER.test(text.slice(i + 1 + x.name.length).match(/^./u)?.[0] ?? ""));
      if (p) push(i, i + 1 + p.name.length, { person: p.id });
    } else if (text[i] === "h" && (i === 0 || !LETTER.test(text[i - 1]!))) {
      const url = /^https?:\/\/[^\s<>"]+/.exec(text.slice(i, i + 2000))?.[0].replace(/[.,;:!?)\]}'’”]+$/, "");
      if (url && url.length > 8 && URL.canParse(url)) push(i, i + url.length, { link: url });
    }
  }
  if (plain < text.length) out.push({ text: text.slice(plain) });
  return out;
}
/** Who is told. Several people with the same name: the ones chosen from the list; when typed by hand, all of them, so nobody is left out in silence. */
export function mentionsIn(text: string, people: readonly Person[], picked: readonly PersonId[] = []): PersonId[] {
  const out = new Set<PersonId>();
  for (const p of pieces(text, people)) {
    if (!p.person) continue;
    const name = people.find((x) => x.id === p.person)!.name, same = people.filter((x) => x.name === name), chosen = same.filter((x) => picked.includes(x.id));
    for (const x of chosen.length ? chosen : same) out.add(x.id);
  }
  return [...out];
}
