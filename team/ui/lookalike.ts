// Names a person would take for the same: "Olga" with a Cyrillic O, "Quinn" with a small L (CONTRACT 1, Names). Only for a warning on screen,
// never for a decision about records. The letters are those that look alike in the fonts LiOS uses, not all of Unicode's list.
const LIKE: Record<string, string> = Object.fromEntries([
  ["a", "аαɑ"], ["b", "вβь"], ["c", "сϲ"], ["d", "ԁ"], ["e", "еεё"], ["g", "ɡ"], ["h", "нһ"], ["j", "јϳ"], ["k", "кκ"], ["l", "iı1|іιӏļłǀ!"], ["m", "мμ"], ["n", "пηո"],
  ["o", "оο0օ०০੦૦୦௦౦೦൦"], ["p", "рρ"], ["q", "ԛ"], ["r", "гᴦ"], ["s", "ѕ5"], ["t", "тτ"], ["u", "υսц"], ["v", "ѵν"], ["w", "ԝωш"], ["x", "хχ"], ["y", "уγү"], ["z", "ᴢ2ζ"],
].flatMap(([to, from]) => [...from!].map((c) => [c, to!])));
const bare = (name: string): string => [...name.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f\u200c\u200d\s._\-'’"]/g, "")].map((c) => LIKE[c] ?? c).join("").replace(/rn/g, "m").replace(/vv/g, "w");
/** The first of `others` that looks like `name`, itself included. */
export function looksLike(name: string, others: readonly string[]): string | undefined { const n = bare(name); return n ? others.find((o) => bare(o) === n) : undefined; }
const split = (s: string): string[] => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s.normalize("NFC"))].map((x) => x.segment);
/** Both names in pieces; `other`: this piece is not in the other name. Letters that only look the same are other ones. */
export function differing(a: string, b: string): [Piece[], Piece[]] {
  const x = split(a), y = split(b), long = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) long[i]![j] = x[i] === y[j] ? 1 + long[i + 1]![j + 1]! : Math.max(long[i + 1]![j]!, long[i]![j + 1]!);
  const out: [Piece[], Piece[]] = [[], []], add = (to: Piece[], text: string, other: boolean) => { const last = to.at(-1); if (last && last.other === other) last.text += text; else to.push({ text, other }); };
  let i = 0, j = 0; while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { add(out[0], x[i++]!, false); add(out[1], y[j++]!, false); }
    else if (j >= y.length || (i < x.length && long[i + 1]![j]! >= long[i]![j + 1]!)) add(out[0], x[i++]!, true); else add(out[1], y[j++]!, true);
  }
  return out;
}
export interface Piece { text: string; other: boolean }
