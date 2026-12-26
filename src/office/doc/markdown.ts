// Markdown to the document's own parts: for opening a .md file and for what the AI adds. Adapted from our old app's server/fileBridgeMarkdown.ts (its hand-written
// parser); what the editor cannot hold (front matter, HTML, pictures, rules) is named.
import type { JSONContent } from "@tiptap/core";
import { safeLink } from "../../../team/ui/doc/schema.ts";

type Mark = { type: string; attrs?: { href: string } };
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/, FENCE = /^ {0,3}(`{3,}|~{3,})/, QUOTE = /^ {0,3}>/, ITEM = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/, HTML = /^ {0,3}<(?:[A-Za-z][\w-]*(?:[\s>/]|$)|\/[A-Za-z]|!--)/, IMAGE = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/, PUNCTUATION = /[!-/:-@[-`{-~]/, WORD = /[\p{L}\p{N}]/u;
const interrupts = (line: string) => ATX.test(line) || FENCE.test(line) || QUOTE.test(line) || RULE.test(line) || HTML.test(line) || ITEM.test(line);

/** Text with its marks; "\n" becomes a line break. */
export function textNodes(text: string, marks: Mark[] = []): JSONContent[] {
  return text.split(/(\n)/).filter(Boolean).map((part) => (part === "\n" ? { type: "hardBreak" } : { type: "text", text: part, ...(marks.length ? { marks } : {}) }));
}

function inline(source: string): JSONContent[] {
  const out: JSONContent[] = [];
  const emit = (chunk: string, marks: Mark[]) => out.push(...textNodes(chunk, marks));
  const add = (marks: Mark[], mark: Mark) => (marks.some((m) => m.type === mark.type) ? marks : [...marks, mark]);
  const closer = (s: string, from: number, delimiter: string) => {
    for (let j = from; j < s.length; j++) {
      if (s[j] === "\\") { j++; continue; }
      if (s.startsWith(delimiter, j) && j > from && !/\s/.test(s[j - 1]!) && (delimiter[0] !== "_" || !WORD.test(s[j + delimiter.length] ?? ""))) return j;
    }
    return -1;
  };
  const walk = (s: string, marks: Mark[]) => {
    let plain = "";
    const flush = () => { if (plain) emit(plain, marks); plain = ""; };
    for (let i = 0; i < s.length;) {
      const char = s[i]!;
      if (char === "\\" && PUNCTUATION.test(s[i + 1] ?? "")) { plain += s[i + 1]; i += 2; continue; }
      if (char === "`") {
        const end = s.indexOf("`", i + 1);
        if (end > i + 1) { flush(); emit(s.slice(i + 1, end), add(marks, { type: "code" })); i = end + 1; continue; }
      }
      if (char === "[") {
        const link = /^\[((?:\\.|[^\]\\])*)\]\(\s*<?([^\s)>]*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec(s.slice(i));
        if (link && safeLink(link[2])) { flush(); walk(link[1]!, add(marks, { type: "link", attrs: { href: link[2]! } })); i += link[0].length; continue; }
      }
      const delimiter = ["**", "__", "~~", "*", "_"].find((d) => s.startsWith(d, i));
      if (delimiter && s[i + delimiter.length] && !/\s/.test(s[i + delimiter.length]!) && (delimiter[0] !== "_" || !WORD.test(s[i - 1] ?? ""))) {
        const end = closer(s, i + delimiter.length, delimiter);
        if (end > 0) {
          flush();
          walk(s.slice(i + delimiter.length, end), add(marks, { type: delimiter === "~~" ? "strike" : delimiter.length === 2 ? "bold" : "italic" }));
          i = end + delimiter.length; continue;
        }
      }
      plain += char; i++;
    }
    flush();
  };
  walk(source, []);
  return out;
}

const paragraph = (content: JSONContent[]): JSONContent => ({ type: "paragraph", ...(content.length ? { content } : {}) });
const joined = (lines: readonly string[]): JSONContent[] => lines.flatMap((line, i) => (i ? [{ type: "hardBreak" }, ...inline(line)] : inline(line)));

export function readMarkdown(source: string): { blocks: JSONContent[]; notes: string[] } {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/), blocks: JSONContent[] = [], notes = new Set<string>();
  let i = 0;
  if (/^(---|\+\+\+)\s*$/.test(lines[0] ?? "")) {
    const close = lines.findIndex((line, at) => at > 0 && line.trim() === lines[0]!.trim());
    if (close > 0) { notes.add("the information at the top of the file"); i = close + 1; }
  }
  while (i < lines.length) {
    const text = lines[i]!;
    if (!text.trim()) { i++; continue; }
    const fence = FENCE.exec(text);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(fence[1]!); i++) body.push(lines[i]!);
      i++; blocks.push(paragraph(textNodes(body.join("\n"), body.join("") ? [{ type: "code" }] : []))); continue;
    }
    const heading = ATX.exec(text);
    if (heading) { const content = inline((heading[2] ?? "").trim()); blocks.push({ type: "heading", attrs: { level: Math.min(3, heading[1]!.length) }, ...(content.length ? { content } : {}) }); i++; continue; }
    if (RULE.test(text)) { notes.add("divider lines"); i++; continue; }
    if (HTML.test(text)) { notes.add("HTML parts"); while (i < lines.length && lines[i]!.trim()) i++; continue; }
    if (IMAGE.test(text)) { notes.add("pictures"); i++; continue; }
    if (QUOTE.test(text)) {
      const inside: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) inside.push(lines[i++]!.replace(/^ {0,3}> ?/, "").trim());
      blocks.push({ type: "blockquote", content: [paragraph(joined(inside))] }); continue;
    }
    if (text.includes("|") && TABLE_RULE.test(lines[i + 1] ?? "") && lines[i + 1]!.includes("-")) {
      const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replaceAll("\\|", "|"));
      const rows = [cells(text)];
      for (i += 2; i < lines.length && lines[i]!.trim() && lines[i]!.includes("|"); i++) rows.push(cells(lines[i]!));
      const width = rows[0]!.length;
      blocks.push({ type: "table", content: rows.map((row, r) => ({ type: "tableRow", content: Array.from({ length: width }, (_, c) => ({ type: r ? "tableCell" : "tableHeader", content: [paragraph(inline(row[c] ?? ""))] })) })) });
      continue;
    }
    if (ITEM.test(text)) {
      const items: { indent: number; ordered: boolean; text: string }[] = [];
      for (; i < lines.length; i++) {
        const match = ITEM.exec(lines[i]!);
        if (match && !RULE.test(lines[i]!)) items.push({ indent: match[1]!.length, ordered: /\d/.test(match[2]!), text: match[3]! });
        else if (lines[i]!.trim() && /^\s+\S/.test(lines[i]!)) items[items.length - 1]!.text += ` ${lines[i]!.trim()}`;
        else if (!lines[i]!.trim() && ITEM.test(lines[i + 1] ?? "")) continue;
        else break;
      }
      blocks.push(...lists(items.map((x) => ({ level: x.indent, ordered: x.ordered, content: paragraph(inline(x.text.trim())) })))); continue;
    }
    const inside = [text.trim()];
    for (i++; i < lines.length && lines[i]!.trim() && !interrupts(lines[i]!) && !/^ {0,3}(=+|-+)\s*$/.test(lines[i]!); i++) inside.push(lines[i]!.trim());
    blocks.push(paragraph(joined(inside)));
  }
  return { blocks, notes: [...notes] };
}

export interface ListLine { level: number; ordered: boolean; content: JSONContent }
/** Lines with their depth, as lists inside each other. A change between bullets and numbers on the same depth begins another list. */
export function lists(lines: readonly ListLine[]): JSONContent[] {
  const top: JSONContent[] = [], open: { level: number; list: JSONContent }[] = [];
  for (const line of lines) {
    const type = line.ordered ? "orderedList" : "bulletList";
    while (open.length && (open[open.length - 1]!.level > line.level || (open[open.length - 1]!.level === line.level && open[open.length - 1]!.list.type !== type))) open.pop();
    if (!open.length || open[open.length - 1]!.level < line.level) {
      const list: JSONContent = { type, content: [] }, up = open[open.length - 1];
      if (up) up.list.content![up.list.content!.length - 1]!.content!.push(list); else top.push(list);
      open.push({ level: line.level, list });
    }
    open[open.length - 1]!.list.content!.push({ type: "listItem", content: [line.content] });
  }
  return top;
}
