// The writing front: the newest words come in the colour of the light and turn to ink. As a step of the Markdown drawing it marks the last words of the last block only.
interface Node { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: Node[] }
const BLOCK = /^(p|h[1-6]|td|th|li|dt|dd)$/, WHOLE = /^(code|pre|svg|math|img)$/;
export const NEWEST = 24;
/** Words are marked in lots of so many, the last two lots. Each lot has another name than the two before it, so React keeps a word's own element while it stands and never
 *  gives an old one to a new word, which would then not come in. */
const LOT = NEWEST / 2, NAMES = ["w-a", "w-b", "w-c", "w-d"];

/** The words of a text, and what stands between them, in order. Put together again they are the text. */
export const words = (text: string): string[] => text.split(/(\s+)/).filter(Boolean);
const isWord = (w: string) => !/^\s/.test(w);

function last(node: Node): Node | null {
  for (let i = (node.children?.length ?? 0) - 1; i >= 0; i--) {
    const child = node.children![i];
    if (child.type !== "element") { if (child.value?.trim()) return null; continue; }
    if (WHOLE.test(child.tagName!)) return null;
    return last(child) ?? (BLOCK.test(child.tagName!) ? child : null);
  }
  return null;
}
const count = (node: Node): number => (node.children ?? []).reduce((n, c) => n + (c.type === "text" ? words(c.value!).filter(isWord).length : c.type === "element" && !WHOLE.test(c.tagName!) ? count(c) : 0), 0);
/** For `rehypePlugins` while an answer is being written; without it the same text stands plainly. */
export const newWords = () => (tree: Node): void => {
  const block = last(tree); if (!block) return;
  const from = Math.max(0, Math.ceil(count(block) / LOT) - 2) * LOT; let n = 0;
  const mark = (node: Node): void => {
    node.children = node.children?.flatMap((c): Node[] => {
      if (c.type === "element") { if (!WHOLE.test(c.tagName!)) mark(c); return [c]; }
      if (c.type !== "text") return [c];
      const out: Node[] = []; let plain = "";
      for (const w of words(c.value!)) {
        if (!isWord(w) || n++ < from) { plain += w; continue; }
        if (plain) { out.push({ type: "text", value: plain }); plain = ""; }
        out.push({ type: "element", tagName: NAMES[Math.floor((n - 1) / LOT) % NAMES.length], properties: { dataWord: w }, children: [{ type: "text", value: w }] });
      }
      if (plain) out.push({ type: "text", value: plain });
      return out;
    });
  };
  mark(block);
};
