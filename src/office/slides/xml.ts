import { zipSync } from "fflate";

/**
 * Position-keeping XML scanner, so that a save patches exact byte ranges and leaves everything else as it was. Taken from the old app
 * (LiOS Company, server/fileBridgeSupport.ts): the parts PowerPoint needs.
 */

// ── XML spans ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface XmlSpan { name: string; start: number; openEnd: number; closeStart: number; end: number; children: XmlSpan[] }

/** Element tree with source offsets (comments, processing instructions and CDATA are skipped, never elements). */
export function xmlTree(xml: string): XmlSpan {
  const root: XmlSpan = { name: "#root", start: 0, openEnd: 0, closeStart: xml.length, end: xml.length, children: [] };
  const stack = [root];
  const find = (token: string, from: number) => { const at = xml.indexOf(token, from); if (at < 0) throw new Error("The file has broken XML."); return at + token.length; };
  let at = 0;
  while ((at = xml.indexOf("<", at)) !== -1) {
    if (xml.startsWith("<!--", at)) { at = find("-->", at); continue; }
    if (xml.startsWith("<![CDATA[", at)) { at = find("]]>", at); continue; }
    if (xml.startsWith("<?", at) || xml.startsWith("<!", at)) { at = find(">", at); continue; }
    let end = at + 1, quote = "";
    for (; end < xml.length; end++) {
      const char = xml[end];
      if (quote) { if (char === quote) quote = ""; } else if (char === "\"" || char === "'") quote = char; else if (char === ">") break;
    }
    if (end >= xml.length) throw new Error("The file has broken XML.");
    if (xml[at + 1] === "/") {
      const node = stack.pop();
      if (!node || stack.length === 0) throw new Error("The file has broken XML.");
      node.closeStart = at; node.end = end + 1;
    } else {
      const name = /^<([^\s/>]+)/.exec(xml.slice(at, Math.min(end + 1, at + 400)))?.[1] ?? "";
      const node: XmlSpan = { name, start: at, openEnd: end + 1, closeStart: end + 1, end: end + 1, children: [] };
      stack[stack.length - 1]!.children.push(node);
      if (xml[end - 1] !== "/") stack.push(node);
    }
    at = end + 1;
  }
  if (stack.length !== 1) throw new Error("The file has broken XML.");
  return root;
}

export const localName = (name: string) => name.slice(name.lastIndexOf(":") + 1);
export const prefixOf = (name: string) => name.includes(":") ? name.slice(0, name.indexOf(":") + 1) : "";
export const kids = (node: XmlSpan, name: string) => node.children.filter(child => localName(child.name) === name);
export const firstKid = (node: XmlSpan | undefined, name: string) => node?.children.find(child => localName(child.name) === name);
export function descend(node: XmlSpan, name: string): XmlSpan[] {
  const found: XmlSpan[] = [];
  const visit = (item: XmlSpan) => { if (localName(item.name) === name) found.push(item); item.children.forEach(visit); };
  node.children.forEach(visit);
  return found;
}
export const outer = (xml: string, node: XmlSpan) => xml.slice(node.start, node.end);
export const inner = (xml: string, node: XmlSpan) => xml.slice(node.openEnd, node.closeStart);

/** Attribute by local name (`w:val` and `val` both match `val`); `r:id` style keys are preferred for `id`. */
export function attrOf(xml: string, node: XmlSpan, name: string): string | undefined {
  const open = xml.slice(node.start, node.openEnd);
  let plain: string | undefined;
  for (const match of open.matchAll(/\s([\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (match[2] !== name) continue;
    const value = decodeXml(match[3] ?? match[4] ?? "");
    if (match[1] && match[1] !== "xmlns:") return value;
    plain ??= value;
  }
  return plain;
}

export function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (whole, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return ({ lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" } as Record<string, string>)[lower] ?? whole;
  });
}

/** Text for XML; characters XML cannot hold (control characters, lone surrogates) are left out. */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
}

// ── Edits ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Non-overlapping replacements on one string; insertions at the same place keep the order they were added in. */
export class EditList {
  private items: { start: number; end: number; text: string; seq: number }[] = [];
  get size() { return this.items.length; }
  replace(start: number, end: number, text: string) { this.items.push({ start, end, text, seq: this.items.length }); }
  insert(at: number, text: string) { this.replace(at, at, text); }
  remove(node: XmlSpan) { this.replace(node.start, node.end, ""); }
  apply(source: string): string {
    const sorted = [...this.items].sort((a, b) => b.start - a.start || b.end - a.end || b.seq - a.seq);
    let result = source, floor = Infinity;
    for (const edit of sorted) {
      if (edit.end > floor) throw new Error("Overlapping file edits.");
      result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
      floor = Math.min(floor, edit.start);
    }
    return result;
  }
}

/** One part being edited (XML string, its tree and pending edits). */
export interface PartEdit { xml: string; tree: XmlSpan; edits: EditList }
export function partEdit(xml: string): PartEdit { return { xml, tree: xmlTree(xml), edits: new EditList() }; }

// ── Office paragraphs (Word `w:p`, DrawingML `a:p`) ─────────────────────────────────────────────────────────────────

type Segment = { node: XmlSpan; text: string; editable: boolean; from: number; to: number };
const SKIPPED: Record<string, true> = { del: true, moveFrom: true, delText: true, instrText: true, rPr: true, pPr: true, endParaRPr: true, drawing: true, pict: true, object: true };

/** Text pieces of a paragraph in reading order, matching `shared/officeImport.ts` (deleted text and fields skipped). */
export function paragraphSegments(xml: string, paragraph: XmlSpan): Segment[] {
  const segments: Segment[] = [];
  let offset = 0;
  const push = (node: XmlSpan, text: string, editable: boolean) => { segments.push({ node, text, editable, from: offset, to: offset + text.length }); offset += text.length; };
  const visit = (node: XmlSpan) => {
    const name = localName(node.name);
    if (SKIPPED[name] === true) return;
    if (name === "t") { push(node, decodeXml(inner(xml, node)), true); return; }
    if (name === "tab") { push(node, "\t", false); return; }
    if (name === "br" || name === "cr") { push(node, "\n", false); return; }
    node.children.forEach(visit);
  };
  paragraph.children.forEach(visit);
  return segments;
}
export const paragraphText = (xml: string, paragraph: XmlSpan) => paragraphSegments(xml, paragraph).map(item => item.text).join("");

export type Flavor = "word" | "drawing";

/** Run text XML: Word turns tabs and line breaks into `tab`/`br` elements; DrawingML keeps tabs and folds breaks to spaces. */
export function textXml(prefix: string, text: string, flavor: Flavor): string {
  if (flavor === "drawing") return `<${prefix}t>${escapeXml(text.replace(/\r?\n/g, " "))}</${prefix}t>`;
  const parts = text.split(/(\t|\r?\n)/).filter(part => part !== "");
  if (!parts.length) parts.push("");
  return parts.map(part => part === "\t" ? `<${prefix}tab/>` : /^\r?\n$/.test(part) ? `<${prefix}br/>` : `<${prefix}t xml:space="preserve">${escapeXml(part)}</${prefix}t>`).join("");
}

/** The paragraph's full text with `visible` replaced by `next`, keeping whitespace the reader trims. */
export function targetText(full: string, next: string, trim: "end" | "both"): string {
  const lead = trim === "both" ? /^\s*/u.exec(full)![0] : "";
  const visible = trim === "both" ? full.trim() : full.trimEnd();
  return lead + next + full.slice(lead.length + visible.length);
}

/**
 * New XML for `paragraph` whose text becomes `target`, or null when unchanged. Only the changed middle of the text is
 * rewritten, inside the existing runs, so run formatting before and after the change stays as it was.
 */
export function patchParagraph(xml: string, paragraph: XmlSpan, target: string, flavor: Flavor): string | null {
  const segments = paragraphSegments(xml, paragraph);
  const full = segments.map(item => item.text).join("");
  if (full === target) return null;
  const local = new EditList();
  const base = paragraph.start;
  const editable = segments.filter(item => item.editable);
  if (!editable.length) {
    const prefix = prefixOf(paragraph.name);
    let props = "";
    if (flavor === "word") {
      const pPr = firstKid(paragraph, "pPr");
      const rPr = firstKid(pPr, "rPr");
      if (rPr) props = outer(xml, rPr);
    } else {
      const end = firstKid(paragraph, "endParaRPr");
      if (end) props = outer(xml, end).replace(/^<([^\s/>]*?)endParaRPr/, "<$1rPr").replace(/<\/([^\s>]*?)endParaRPr>$/, "</$1rPr>");
    }
    segments.forEach(item => local.replace(item.node.start - base, item.node.end - base, ""));
    const run = `<${prefix}r>${props}${textXml(prefix, target, flavor)}</${prefix}r>`;
    const open = xml.slice(paragraph.start, paragraph.openEnd);
    if (paragraph.openEnd === paragraph.end) return `${open.replace(/\s*\/>$/, ">")}${run}</${paragraph.name}>`;
    const endProps = flavor === "drawing" ? firstKid(paragraph, "endParaRPr") : undefined;
    local.insert((endProps?.start ?? paragraph.closeStart) - base, run);
    return local.apply(outer(xml, paragraph));
  }
  let head = 0;
  while (head < full.length && head < target.length && full[head] === target[head]) head++;
  let tail = 0;
  while (tail < full.length - head && tail < target.length - head && full[full.length - 1 - tail] === target[target.length - 1 - tail]) tail++;
  const oldEnd = full.length - tail, middle = target.slice(head, target.length - tail);
  const host = editable.find(item => item.from < head && head <= item.to) ?? editable.find(item => item.from >= head) ?? editable[editable.length - 1]!;
  for (const item of segments) {
    if (!item.editable) {
      if (item.from >= head && item.to <= oldEnd && item.to > item.from) local.replace(item.node.start - base, item.node.end - base, "");
      continue;
    }
    const length = item.text.length;
    const a = Math.min(length, Math.max(0, head - item.from)), b = Math.min(length, Math.max(0, oldEnd - item.from));
    const touched = item === host || (item.to > head && item.from < oldEnd);
    if (!touched) continue;
    const next = item.text.slice(0, a) + (item === host ? middle : "") + item.text.slice(Math.max(a, b));
    if (next !== item.text) local.replace(item.node.start - base, item.node.end - base, textXml(prefixOf(item.node.name), next, flavor));
  }
  return local.apply(outer(xml, paragraph));
}

/** A fresh paragraph copying `template`'s paragraph and first-run formatting (never its section break). */
export function cloneParagraph(xml: string, template: XmlSpan, text: string, flavor: Flavor): string {
  const prefix = prefixOf(template.name);
  const pPr = firstKid(template, "pPr");
  const props = pPr ? outer(xml, pPr).replace(/<([\w.-]+:)?sectPr\b[\s\S]*?<\/([\w.-]+:)?sectPr>|<([\w.-]+:)?sectPr\b[^>]*\/>/g, "") : "";
  const run = descend(template, "r")[0];
  const rPr = firstKid(run, "rPr");
  return `<${prefix}p>${props}<${prefix}r>${rPr ? outer(xml, rPr) : ""}${textXml(prefix, text, flavor)}</${prefix}r></${prefix}p>`;
}

export interface ParagraphRef { p: XmlSpan; box?: XmlSpan }

/**
 * Rewrites a run of paragraphs holding `oldLines` so they hold `newLines`: unchanged lines at both ends stay as they
 * are, changed lines are patched in place, extra lines are added after their neighbour (copying its formatting) and
 * removed lines are deleted (a text box always keeps one paragraph).
 */
export function patchLines(part: PartEdit, paragraphs: readonly ParagraphRef[], oldLines: readonly string[], newLines: readonly string[], flavor: Flavor, trim: "end" | "both"): void {
  const { xml, edits } = part;
  let head = 0;
  while (head < oldLines.length && head < newLines.length && oldLines[head] === newLines[head]) head++;
  let tail = 0;
  while (tail < oldLines.length - head && tail < newLines.length - head && oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]) tail++;
  const old = paragraphs.slice(head, paragraphs.length - tail), added = newLines.slice(head, newLines.length - tail);
  const pairs = Math.min(old.length, added.length);
  const removedPerBox = new Map<XmlSpan, number>();
  for (let index = 0; index < old.length; index++) {
    const ref = old[index]!;
    let text = added[index];
    if (index >= pairs) {
      const box = ref.box;
      const removed = box ? removedPerBox.get(box) ?? 0 : 0;
      if (!box || kids(box, "p").length - removed > 1) {
        if (box) removedPerBox.set(box, removed + 1);
        edits.remove(ref.p);
        continue;
      }
      text = "";
    }
    const patched = patchParagraph(xml, ref.p, targetText(paragraphText(xml, ref.p), text!, trim), flavor);
    if (patched !== null) edits.replace(ref.p.start, ref.p.end, patched);
  }
  if (added.length <= pairs) return;
  const anchorRef = pairs ? old[pairs - 1]! : paragraphs[head - 1] ?? paragraphs[head] ?? paragraphs[0];
  if (!anchorRef) return;
  const after = pairs > 0 || head > 0;
  const at = after ? anchorRef.p.end : anchorRef.p.start;
  edits.insert(at, added.slice(pairs).map(line => cloneParagraph(xml, anchorRef.p, line, flavor)).join(""));
}

// ── ZIP ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Rewrites a package: unchanged entries keep their exact bytes and order; `null` removes an entry. */
export function rezip(files: ReadonlyMap<string, Uint8Array>, changed: ReadonlyMap<string, Uint8Array | null>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, bytes] of files) {
    const replacement = changed.has(name) ? changed.get(name) : bytes;
    if (replacement) entries[name] = replacement;
  }
  for (const [name, bytes] of changed) if (bytes && !files.has(name)) entries[name] = bytes;
  return zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1) });
}

export const utf8 = (bytes: Uint8Array) => new TextDecoder("utf-8").decode(bytes);
export const bytesOf = (text: string) => new TextEncoder().encode(text);
