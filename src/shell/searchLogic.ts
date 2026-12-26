/** How the search over everything (Cmd+K) finds a thing by its words. What there is to find stands in searchList.ts, how it is drawn in Search.tsx. Nothing here draws or asks. */

export const GROUPS = ["Do", "Go to", "Chats", "Settings", "Files of this folder"] as const;
export type Group = (typeof GROUPS)[number];
/** What an entry is for the engine (docs/E2-ONE-DOOR.md): `opens` shows something, `changes` can be taken back, `asks` puts a card first, `person` is the person's alone. */
export type EngineKind = "opens" | "changes" | "asks" | "person";
export type Restore = () => void | Promise<void>;
export interface Entry {
  engine: EngineKind; /** `changes`: does it, and answers the way back. */ change?: () => Restore | Promise<Restore>;
  /** `changes`: what is so now, read from the list made anew and from what LiOS keeps. */ now?: (list: readonly Entry[]) => string;
  /** `person`: where it is done, when there is a place to open. */ place?: () => void; /** `person`: why only the person. */ why?: string;
  /** A name somebody else gave (a chat, a file, a team document): the engine gets it apart from LiOS's words, as data. */ title?: string; /** That name is a stranger's. */ outside?: string;
  id: string; group: Group; /** What the person reads. */ label: string; /** One sentence more about it. */ says?: string;
  /** Other words for it, with commas between them: what a person might call it. */ words?: string;
  /** The shortcut, as `Kbd` takes it. */ keys?: string; /** A quiet word at the right: a time, a folder. */ note?: string;
  /** Why it cannot be done now. It is found all the same, and does nothing. */ off?: string;
  /** Not in the list before something is typed: one of very many. */ quiet?: boolean;
  /** A typed command: with "/" before it all of them, else only those that have other words, after what has a name of its own. */ command?: boolean;
  /** Its own words cannot tell that it fits: somebody else looked into it (a chat that has the words inside). */ found?: boolean;
  run: () => void;
}

/** Words of a text in small letters without accents; a sign that begins a command stays with its word ("/new"). */
export const wordsOf = (text: string): string[] => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[/@^#!$]+[\p{L}\p{N}-]*|[\p{L}\p{N}]+/gu) ?? [];
/** Said along with what is meant: "how do i change the model" looks for "change model". */
const FILLERS = new Set(["a", "an", "the", "my", "me", "i", "do", "does", "how", "can", "to", "of", "and", "or", "in", "is", "it", "for", "with", "please", "want", "where", "this", "that"]);
export const askedFor = (query: string): string[] => { const all = wordsOf(query), some = all.filter((w) => !FILLERS.has(w)); return some.length ? some : all; };

interface Seen { label: string[]; name: string; plain: string; phrases: string[]; words: string[]; note: string[]; says: string[] }
const seen = new WeakMap<Entry, Seen>();
function look(e: Entry): Seen {
  let s = seen.get(e);
  if (!s) {
    const label = wordsOf(e.label), phrases = (e.words ?? "").split(",").map((p) => wordsOf(p).join(" ")).filter(Boolean);
    s = { label, name: label.join(" "), plain: askedFor(e.label).join(" "), phrases, words: phrases.flatMap((p) => p.split(" ")), note: wordsOf(e.note ?? ""), says: wordsOf(e.says ?? "") };
    seen.set(e, s);
  }
  return s;
}
const begins = (all: string[], word: string) => all.some((w) => w.startsWith(word));

/** How far one word is from the entry: its name, its other words, its note, a part of a word, its sentence; null when it is nowhere. */
function far(s: Seen, word: string): number | null {
  if (begins(s.label, word)) return 2;
  if (begins(s.words, word)) return 3;
  if (begins(s.note, word)) return 3.5;
  if (word.length >= 3 && (s.name.includes(word) || s.words.some((w) => w.includes(word)))) return 4;
  return word.length >= 3 && begins(s.says, word) ? 5 : null;
}
/** 0 is the very name, more is further off; null: it does not fit. Every word has to be there. */
export function score(e: Entry, query: string): number | null {
  const q = askedFor(query), s = look(e);
  if (!q.length) return null;
  const whole = q.join(" "), all = wordsOf(query).join(" "), extra = e.command ? 1 : e.quiet ? 1.6 : 0; // one of very many comes after what has a place of its own
  if (s.name === all) return extra;
  if (s.plain === whole) return .2 + extra;
  if (s.phrases.includes(all) || s.phrases.includes(whole)) return .5 + extra;
  if (s.name.startsWith(all) || s.plain.startsWith(whole)) return 1 + extra;
  if (s.phrases.some((p) => p.startsWith(all) || p.startsWith(whole))) return 1.5 + extra;
  let sum = 0;
  for (const word of q) { const at = far(s, word); if (at === null) return e.found ? 6 : null; sum += at; }
  return sum / q.length + extra;
}

/** So many words of what was asked fit the entry: for the nearest ones when none fits. */
export const fitting = (e: Entry, query: string): number => { const s = look(e); return askedFor(query).filter((w) => w.length > 1 && far(s, w) !== null).length; };

export interface Found { group: Group; items: Entry[]; /** So many more fit. */ more: number }
/** What fits, in its groups, the best group first; `most` of each. Without a word: everything a person can do or open, a few of the chats and files. */
export function find(entries: readonly Entry[], query: string, most = 8): Found[] {
  const typed = query.trim();
  if (!wordsOf(typed).length) return GROUPS.map((group) => { const all = entries.filter((e) => e.group === group && !e.quiet && !e.command); const few = group === "Chats" || group.startsWith("Files") ? 5 : all.length; return { group, items: all.slice(0, few), more: Math.max(0, all.length - few) }; }).filter((g) => g.items.length);
  const slash = typed.startsWith("/"), can = entries.filter((e) => !e.command || slash || (e.words !== undefined && !e.off)), of = slash ? 60 : most;
  let hits = can.flatMap((entry) => { const at = score(entry, typed); return at === null ? [] : [{ entry, at }]; });
  // Not one has all the words: those that have at least half of them, the most first.
  const q = askedFor(typed);
  if (!hits.length && q.length > 1) hits = can.flatMap((entry) => { const s = look(entry), n = q.filter((w) => w.length > 1 && far(s, w) !== null).length; return n * 2 >= q.length && !entry.quiet ? [{ entry, at: 10 - n }] : []; });
  return GROUPS.map((group) => { const all = hits.filter((h) => h.entry.group === group).sort((a, b) => a.at - b.at); return { group, best: all[0]?.at ?? Infinity, items: all.slice(0, of).map((h) => h.entry), more: Math.max(0, all.length - of) }; })
    .filter((g) => g.items.length).sort((a, b) => a.best - b.best).map(({ group, items, more }) => ({ group, items, more }));
}

/** The place after a step with the arrows; the ends meet. */
export const step = (at: number, by: 1 | -1, count: number): number => (count ? (at + by + count) % count : -1);
