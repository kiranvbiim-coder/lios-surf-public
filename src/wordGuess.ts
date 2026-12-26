/** The words that may come next while a person types: those that most often followed the same words in what they sent before (learnt.ts). Nothing leaves this computer and no AI is asked.
 *  Without a match there is no guess, so somebody new sees none until they have written a few messages. */
const MOST = 4;
/** Longer than a word anybody types, or letters and digits mixed: an address, a key, a number of an order. Never offered. */
const NO_WORD = /^\S{25,}$|(?=\S*\d)(?=\S*[a-z])\S{9,}|:\/\/|@/i;
const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);
const plain = (word: string): string => word.toLowerCase().replace(/^[("'“‘]+|[)"'”’.,;:!?]+$/g, "");
const ENDS = /[.!?;:]$/;

/** What to write after `typed`, or "". `typed` is the whole message with the cursor at its end; `sent` is newest first. */
export function guess(typed: string, sent: readonly string[]): string {
  const line = typed.slice(typed.lastIndexOf("\n") + 1), begun = /\S$/.test(line), all = wordsOf(line);
  if (all.length === 0 || /^[/!$#]/.test(typed) || (begun && /^[@/#$!]/.test(all.at(-1)!))) return "";
  const part = begun ? all.pop()! : "", before = all.slice(-3).map(plain);
  if (begun ? before.length === 0 && part.length < 3 : before.length < 2) return "";
  // How well a place fits: how many of the words before it are the same. Of the places that fit best the most frequent next word wins, and of those as frequent the latest.
  let best = 0; const next = new Map<string, { count: number; rest: string[] }>();
  for (const message of sent) for (const said of message.split("\n")) {
    const words = wordsOf(said);
    for (let i = 0; i < words.length; i++) {
      if (part && !(words[i].length > part.length && words[i].toLowerCase().startsWith(part.toLowerCase()))) continue;
      let same = 0;
      while (same < before.length && i - 1 - same >= 0 && !ENDS.test(words[i - 1 - same]) && plain(words[i - 1 - same]) === before[before.length - 1 - same]) same++;
      if (same < best || (same === 0 && before.length > 0 && part.length < 3) || (!part && same < 2)) continue;
      if (same > best) { best = same; next.clear(); }
      const key = plain(words[i]), was = next.get(key);
      if (was) was.count++; else next.set(key, { count: 1, rest: words.slice(i, i + MOST) });
    }
  }
  const won = [...next.values()].reduce<{ count: number; rest: string[] } | null>((a, b) => (a === null || b.count > a.count ? b : a), null);
  if (!won) return "";
  // A word is offered only when the person has written it at least twice.
  const counts = new Map<string, number>();
  for (const message of sent) for (const word of wordsOf(message)) counts.set(plain(word), (counts.get(plain(word)) ?? 0) + 1);
  const out: string[] = [];
  for (const word of won.rest) { if (NO_WORD.test(word) || (counts.get(plain(word)) ?? 0) < 2) break; out.push(word); if (ENDS.test(word)) break; }
  return out.length === 0 ? "" : out.join(" ").slice(part.length);
}
