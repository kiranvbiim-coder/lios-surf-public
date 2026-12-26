// Opens and saves Word files. Reading follows our old app's shared/officeImport.ts (on the position-keeping scanner of xml.ts, so no XML package is needed); the new
// file's styles and lists are those of its server/fileBridgeDocx.ts. A file that was opened is patched: a paragraph, list, table or cell that did not change is written
// back byte for byte, so its fonts, colours and pictures stay. What cannot be kept is returned in `lost`, to be said before anything is written.
import type { JSONContent } from "@tiptap/core";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { safeLink } from "../../../team/ui/doc/schema.ts";
import { lists, textNodes, type ListLine } from "./markdown";
import { alignItems, attrOf, decodeXml, escapeXml, firstKid, inner, kids, localName, outer, patchParagraph, textXml, xmlTree, type XmlSpan } from "./xml";

export class DocFileError extends Error {}
const refuse = (why: string): never => { throw new DocFileError(why); };
const MAX_FILE = 32 * 1024 * 1024, MAX_EXPANDED = 96 * 1024 * 1024, MAX_BLOCKS = 20_000;
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PR = "http://schemas.openxmlformats.org/package/2006/relationships";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** One part of the body as it stood in the file. `before`: bookmarks and the like in front of it, written back with it. `group`: it stood inside a form field or
 *  table of contents, which is kept when all of its parts are unchanged. */
interface Item { key: string; node: JSONContent; xml: string; before: string; group?: { id: number; xml: string; size: number } }
export interface WordSource { bytes: Uint8Array; files: Record<string, Uint8Array>; part: string; xml: string; bodyStart: number; bodyEnd: number; tail: string; items: Item[] }
type Normal = (node: JSONContent) => JSONContent;

// ---------- reading ----------

interface Context { xml: string; styles: Map<string, string>; outline: Map<string, number>; ordered: (numId: string, level: string) => boolean; links: Map<string, string>; notes: Set<string> }
const val = (ctx: { xml: string }, node: XmlSpan | undefined, name = "val") => (node ? attrOf(ctx.xml, node, name) : undefined);
const on = (ctx: Context, node: XmlSpan | undefined) => !!node && !["0", "false", "off", "none"].includes(val(ctx, node) ?? "");

function inline(ctx: Context, paragraph: XmlSpan): JSONContent[] {
  const out: JSONContent[] = [];
  const visit = (node: XmlSpan, marks: { type: string; attrs?: { href: string } }[]) => {
    const name = localName(node.name);
    if (name === "del" || name === "moveFrom") { ctx.notes.add("tracked deletions (shown as accepted)"); return; }
    if (name === "delText" || name === "rPr" || name === "pPr" || name === "Fallback") return;
    if (name === "instrText" || name === "fldSimple") ctx.notes.add("fields such as page numbers and cross-references");
    if (name === "drawing" || name === "pict" || name === "object") { ctx.notes.add("pictures and shapes"); return; }
    if (name === "footnoteReference" || name === "endnoteReference") { ctx.notes.add("footnotes"); return; }
    if (name === "commentReference") { ctx.notes.add("comments"); return; }
    let now = marks;
    if (name === "hyperlink") {
      const href = ctx.links.get(val(ctx, node, "id") ?? "");
      if (href && safeLink(href)) now = [...marks, { type: "link", attrs: { href } }];
    }
    if (name === "r") {
      const props = firstKid(node, "rPr"), add = (type: string) => { if (!now.some((m) => m.type === type)) now = [...now, { type }]; };
      if (on(ctx, firstKid(props, "b"))) add("bold");
      if (on(ctx, firstKid(props, "i"))) add("italic");
      if (on(ctx, firstKid(props, "strike"))) add("strike");
      const u = firstKid(props, "u");
      if (u && (val(ctx, u) ?? "single") !== "none") add("underline");
    }
    if (name === "t") { out.push(...textNodes(decodeXml(inner(ctx.xml, node)), now)); return; }
    if (name === "tab") { out.push(...textNodes("\t", now)); return; }
    if (name === "br" || name === "cr") { if (val(ctx, node, "type")) ctx.notes.add("page breaks"); else out.push({ type: "hardBreak" }); return; }
    if (name === "noBreakHyphen" || name === "softHyphen") { out.push(...textNodes(name === "softHyphen" ? "\u00ad" : "\u2011", now)); return; }
    if (name === "instrText") return;
    for (const child of node.children) visit(child, now);
  };
  for (const child of paragraph.children) visit(child, []);
  return out;
}

type Kind = { heading: number } | "quote" | "plain";
function kindOf(ctx: Context, paragraph: XmlSpan): Kind {
  const props = firstKid(paragraph, "pPr"), id = val(ctx, firstKid(props, "pStyle")) ?? "", style = (ctx.styles.get(id) ?? id).toLowerCase();
  const named = /^(?:heading|überschrift|titre)\s*([1-9])$/.exec(style);
  const outline = Number(val(ctx, firstKid(props, "outlineLvl")) ?? ctx.outline.get(id) ?? NaN);
  const level = style === "title" ? 1 : named ? Number(named[1]) : outline >= 0 && outline < 9 ? outline + 1 : null;
  return level ? { heading: Math.min(3, level) } : /quote/.test(style) ? "quote" : "plain";
}
function listOf(ctx: Context, paragraph: XmlSpan): { level: number; ordered: boolean; numId: string } | null {
  const num = firstKid(firstKid(paragraph, "pPr"), "numPr"), numId = val(ctx, firstKid(num, "numId"));
  if (!numId || numId === "0" || typeof kindOf(ctx, paragraph) !== "string") return null;
  const level = val(ctx, firstKid(num, "ilvl")) ?? "0";
  return { level: Number(level) || 0, ordered: ctx.ordered(numId, level), numId };
}
const paragraphNode = (content: JSONContent[]): JSONContent => ({ type: "paragraph", ...(content.length ? { content } : {}) });
function blockOf(ctx: Context, p: XmlSpan): JSONContent {
  const kind = kindOf(ctx, p), content = inline(ctx, p);
  if (kind === "quote") return { type: "blockquote", content: [paragraphNode(content)] };
  return kind === "plain" ? paragraphNode(content) : { type: "heading", attrs: { level: kind.heading }, ...(content.length ? { content } : {}) };
}

/** The paragraphs of one table cell; a table inside it becomes its words. */
function cellContent(ctx: Context, cell: XmlSpan): JSONContent[] {
  const out: JSONContent[] = [];
  const visit = (node: XmlSpan) => {
    const name = localName(node.name);
    if (name === "p") out.push(paragraphNode(inline(ctx, node)));
    else if (name !== "tcPr") { if (name === "tbl") ctx.notes.add("tables inside tables"); node.children.forEach(visit); }
  };
  cell.children.forEach(visit);
  return out.length ? out : [paragraphNode([])];
}
/** Each row's cells with the column they start at. */
function grid(ctx: Context, table: XmlSpan): { row: XmlSpan; cells: { cell: XmlSpan; at: number; wide: number; merge: "restart" | "continue" | null }[] }[] {
  return kids(table, "tr").map((row) => {
    let at = 0;
    return { row, cells: kids(row, "tc").map((cell) => {
      const props = firstKid(cell, "tcPr"), wide = Math.max(1, Math.min(100, Number(val(ctx, firstKid(props, "gridSpan")) ?? 1) || 1)), v = firstKid(props, "vMerge");
      const found = { cell, at, wide, merge: v ? (val(ctx, v) === "restart" ? "restart" as const : "continue" as const) : null };
      at += wide;
      return found;
    }) };
  });
}
function tableOf(ctx: Context, table: XmlSpan): JSONContent | null {
  const rows = grid(ctx, table), content = rows.map(({ row, cells }, r) => ({ type: "tableRow", content: cells.flatMap(({ cell, at, wide, merge }) => {
    if (merge === "continue") return [];
    let tall = 1;
    if (merge === "restart") while (rows[r + tall]?.cells.some((c) => c.at === at && c.merge === "continue")) tall++;
    const header = !!firstKid(firstKid(row, "trPr"), "tblHeader");
    return [{ type: header ? "tableHeader" : "tableCell", ...(wide > 1 || tall > 1 ? { attrs: { colspan: wide, rowspan: tall } } : {}), content: cellContent(ctx, cell) }];
  }) })).filter((row) => row.content.length);
  return content.length ? { type: "table", content } : null;
}

const WRAPPERS = new Set(["sdt", "sdtContent", "customXml", "ins", "smartTag", "moveTo"]);
const isBlock = (node: XmlSpan): boolean => ["p", "tbl"].includes(localName(node.name)) || (WRAPPERS.has(localName(node.name)) && node.children.some(isBlock));

function bodyItems(ctx: Context, body: XmlSpan, normal: Normal): { items: Item[]; tail: string } {
  const items: Item[] = [], xml = ctx.xml;
  let before = "", groups = 0;
  const push = (node: JSONContent, own: string) => {
    if (items.length >= MAX_BLOCKS) refuse("This document is too long to open here.");
    const made = normal(node);
    items.push({ key: JSON.stringify(made), node: made, xml: own, before }); before = "";
  };
  const walk = (nodes: readonly XmlSpan[]) => {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!, name = localName(node.name);
      if (name === "p") {
        if (!listOf(ctx, node)) { push(blockOf(ctx, node), outer(xml, node)); continue; }
        // A run of list paragraphs is one list; bullets and numbers at the top level are separate lists.
        const first = listOf(ctx, node)!, lines: ListLine[] = [];
        let j = i;
        for (; j < nodes.length && localName(nodes[j]!.name) === "p"; j++) {
          const list = listOf(ctx, nodes[j]!);
          if (!list || (list.level <= first.level && list.ordered !== first.ordered)) break;
          lines.push({ level: list.level, ordered: list.ordered, content: paragraphNode(inline(ctx, nodes[j]!)) });
        }
        const made = lists(lines), own = xml.slice(node.start, nodes[j - 1]!.end);
        // Lines that start deeper than they go on would make two lists: then each is read by itself.
        if (made.length === 1) push(made[0]!, own); else for (let k = i; k < j; k++) push(lists([lines[k - i]!])[0]!, outer(xml, nodes[k]!));
        i = j - 1;
      } else if (name === "tbl") {
        const table = tableOf(ctx, node);
        if (table) push(table, outer(xml, node)); else before += outer(xml, node);
      } else if (name === "sectPr" && i === nodes.length - 1) continue;
      else if (WRAPPERS.has(name) && isBlock(node)) {
        const from = items.length, lead = before;
        before = "";
        walk(name === "sdt" ? (firstKid(node, "sdtContent")?.children ?? []) : node.children);
        ctx.notes.add("form fields, tables of contents and tracked insertions");
        const size = items.length - from, id = ++groups;
        if (size) { for (let k = from; k < items.length; k++) items[k]!.group ??= { id, xml: outer(xml, node), size }; items[from]!.before = lead + items[from]!.before; }
        else before = lead + outer(xml, node);
      } else before += outer(xml, node);
    }
  };
  walk(body.children);
  const sect = body.children[body.children.length - 1];
  return { items, tail: before + (sect && localName(sect.name) === "sectPr" ? outer(xml, sect) : "") };
}

function unpack(bytes: Uint8Array): Record<string, Uint8Array> {
  if (bytes.length > MAX_FILE) refuse("This file is too large to open here (at most 32 MB).");
  let total = 0, files: Record<string, Uint8Array> = {};
  try { files = unzipSync(bytes, { filter: (file) => { total += file.originalSize; if (total > MAX_EXPANDED) throw new Error("too large"); return !file.name.endsWith("/"); } }); }
  catch (cause) { throw new DocFileError("This file could not be read. Check that it is a Word (.docx) file.", { cause }); }
  return files;
}
function partXml(files: Record<string, Uint8Array>, name: string): { xml: string; tree: XmlSpan } | null {
  const bytes = files[name];
  if (!bytes) return null;
  const xml = strFromU8(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) refuse("This file could not be read safely.");
  return { xml, tree: xmlTree(xml) };
}
const root = (part: { tree: XmlSpan }) => part.tree.children[0]!;
const beside = (part: string, name: string) => part.replace(/[^/]+$/, name);
const relsOf = (part: string) => part.replace(/([^/]+)$/, "_rels/$1.rels");

/** `normal`: how the editor writes a part down, so that an unchanged one is known again. */
export function readDocx(bytes: Uint8Array, normal: Normal): { blocks: JSONContent[]; notes: string[]; source: WordSource } {
  const files = unpack(bytes);
  const main = partXml(files, "_rels/.rels");
  const target = main && kids(root(main), "Relationship").find((r) => /\/officeDocument$/.test(attrOf(main.xml, r, "Type") ?? ""));
  const part = (target && attrOf(main.xml, target, "Target")?.replace(/^\//, "")) || "word/document.xml";
  const document = partXml(files, part) ?? refuse("This file could not be read. Check that it is a Word (.docx) file.");
  const body = firstKid(root(document), "body") ?? refuse("This Word file has no text in it.");

  const links = new Map<string, string>(), rels = partXml(files, relsOf(part));
  for (const r of rels ? kids(root(rels), "Relationship") : []) if (/\/hyperlink$/.test(attrOf(rels!.xml, r, "Type") ?? "")) links.set(attrOf(rels!.xml, r, "Id") ?? "", attrOf(rels!.xml, r, "Target") ?? "");
  const styles = new Map<string, string>(), outline = new Map<string, number>(), sheet = partXml(files, beside(part, "styles.xml"));
  for (const style of sheet ? kids(root(sheet), "style") : []) {
    const id = attrOf(sheet!.xml, style, "styleId") ?? "", name = val(sheet!, firstKid(style, "name")), level = val(sheet!, firstKid(firstKid(style, "pPr"), "outlineLvl"));
    if (name) styles.set(id, name);
    if (level !== undefined) outline.set(id, Number(level));
  }
  const abstract = new Map<string, string>(), numbers = new Map<string, string>(), numbering = partXml(files, beside(part, "numbering.xml"));
  for (const item of numbering ? kids(root(numbering), "abstractNum") : []) for (const level of kids(item, "lvl"))
    abstract.set(`${attrOf(numbering!.xml, item, "abstractNumId")}/${attrOf(numbering!.xml, level, "ilvl")}`, val(numbering!, firstKid(level, "numFmt")) ?? "bullet");
  for (const item of numbering ? kids(root(numbering), "num") : []) numbers.set(attrOf(numbering!.xml, item, "numId") ?? "", val(numbering!, firstKid(item, "abstractNumId")) ?? "");
  const ordered = (numId: string, level: string) => !["bullet", "none"].includes(abstract.get(`${numbers.get(numId)}/${level}`) ?? "bullet");

  const ctx: Context = { xml: document.xml, styles, outline, ordered, links, notes: new Set() };
  const { items, tail } = bodyItems(ctx, body, normal);
  const names = Object.keys(files);
  if (names.some((n) => /(header|footer)\d*\.xml$/.test(n))) ctx.notes.add("headers and footers");
  if (names.some((n) => /vbaProject/i.test(n))) ctx.notes.add("macros (never run)");
  if (items.length) ctx.notes.add("colours, fonts and alignment");
  return { blocks: items.map((i) => i.node), notes: [...ctx.notes], source: { bytes, files, part, xml: document.xml, bodyStart: body.openEnd, bodyEnd: body.closeStart, tail, items } };
}

// ---------- writing ----------

const style = (id: string, name: string, props: string, run: string) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${props}</w:pPr><w:rPr>${run}</w:rPr></w:style>`;
const OUR_STYLES: Record<string, string> = {
  ...Object.fromEntries([32, 28, 24].map((size, i) => [`heading ${i + 1}`, style(`Heading${i + 1}`, `heading ${i + 1}`, `<w:keepNext/><w:spacing w:before="240"/><w:outlineLvl w:val="${i}"/>`, `<w:b/><w:sz w:val="${size}"/>`)])),
  quote: style("Quote", "Quote", '<w:ind w:left="720"/>', "<w:i/>"),
};
const level = (i: number, format: string, text: string) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
const abstractNum = (id: number, ordered: boolean) => `<w:abstractNum w:abstractNumId="${id}">${Array.from({ length: 9 }, (_, i) => level(i, ordered ? "decimal" : "bullet", ordered ? `%${i + 1}.` : "•")).join("")}</w:abstractNum>`;

/** The package a new document starts from. */
function blankPackage(): Uint8Array {
  const type = (name: string, kind: string) => `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`;
  return zipSync({
    "[Content_Types].xml": strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type("document", "document.main")}${type("styles", "styles")}</Types>`),
    "_rels/.rels": strToU8(`${HEAD}<Relationships xmlns="${PR}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`),
    "word/document.xml": strToU8(`${HEAD}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`),
    "word/_rels/document.xml.rels": strToU8(`${HEAD}<Relationships xmlns="${PR}"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/></Relationships>`),
    "word/styles.xml": strToU8(`${HEAD}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`),
  });
}

/** The file being written: the parts it needs are added when something new needs them. */
class Writer {
  private readonly changed = new Map<string, string>();
  readonly lost = new Set<string>();
  private readonly abstracts = new Map<boolean, number>();
  private readonly links = new Map<string, string>();
  constructor(private readonly source: WordSource) {}
  private text(name: string): string | undefined { return this.changed.get(name) ?? (this.source.files[name] && strFromU8(this.source.files[name]!)); }
  /** Puts `xml` before the closing tag of the part's root element, or before the first child named `ahead`. */
  private add(name: string, xml: string, ahead?: string): void {
    const now = this.text(name)!, top = xmlTree(now).children[0]!;
    if (top.openEnd === top.end) { this.changed.set(name, `${now.slice(0, top.start)}${now.slice(top.start, top.end).replace(/\s*\/>$/, ">")}${xml}</${top.name}>${now.slice(top.end)}`); return; }
    const at = (ahead && firstKid(top, ahead)?.start) || top.closeStart;
    this.changed.set(name, now.slice(0, at) + xml + now.slice(at));
  }
  /** The part beside the document of this kind, made and registered when the file has none. */
  private part(kind: "styles" | "numbering" | "rels"): string {
    const rels = relsOf(this.source.part);
    if (this.text(rels) === undefined) this.changed.set(rels, `${HEAD}<Relationships xmlns="${PR}"></Relationships>`);
    if (kind === "rels") return rels;
    const name = beside(this.source.part, `${kind}.xml`);
    if (this.text(name) !== undefined) return name;
    this.changed.set(name, `${HEAD}<w:${kind} xmlns:w="${W}"></w:${kind}>`);
    this.add(rels, `<Relationship Id="rIdLios${kind}" Type="${R}/${kind}" Target="${kind}.xml"/>`);
    this.add("[Content_Types].xml", `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`);
    return name;
  }
  private styleId(name: string): string {
    const part = this.part("styles"), xml = this.text(part)!;
    const found = kids(xmlTree(xml).children[0]!, "style").find((s) => { const n = firstKid(s, "name"); return n && attrOf(xml, n, "val")?.toLowerCase() === name; });
    if (found) return escapeXml(attrOf(xml, found, "styleId") ?? "");
    this.add(part, OUR_STYLES[name]!);
    return name === "quote" ? "Quote" : `Heading${name.slice(-1)}`;
  }
  /** A new list of its own, so that numbers begin at 1. */
  private numId(ordered: boolean): number {
    const part = this.part("numbering"), xml = this.text(part)!, top = xmlTree(xml).children[0]!;
    const highest = (tag: string, attr: string) => Math.max(0, ...kids(top, tag).map((n) => Number(attrOf(xml, n, attr)) || 0));
    let abstract = this.abstracts.get(ordered);
    if (abstract === undefined) { abstract = highest("abstractNum", "abstractNumId") + 1; this.abstracts.set(ordered, abstract); this.add(part, abstractNum(abstract, ordered), "num"); }
    const id = highest("num", "numId") + 1;
    this.add(part, `<w:num w:numId="${id}"><w:abstractNumId w:val="${abstract}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`);
    return id;
  }
  private linkId(href: string): string {
    let id = this.links.get(href);
    if (!id) {
      const rels = this.part("rels"), had = this.text(rels)!;
      let n = this.links.size + 1;
      while (had.includes(`"rIdLink${n}"`)) n++;
      id = `rIdLink${n}`; this.links.set(href, id);
      this.add(rels, `<Relationship Id="${id}" Type="${R}/hyperlink" Target="${escapeXml(href)}" TargetMode="External"/>`);
    }
    return id;
  }

  private runs(content: readonly JSONContent[] | undefined, bold = false): string {
    return (content ?? []).map((n) => {
      const marks = n.marks ?? [], has = (t: string) => marks.some((m) => m.type === t), href = marks.find((m) => m.type === "link")?.attrs?.href as string | undefined;
      const props = `${has("code") ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>' : ""}${bold || has("bold") ? "<w:b/>" : ""}${has("italic") ? "<w:i/>" : ""}${has("strike") ? "<w:strike/>" : ""}${href ? '<w:color w:val="0563C1"/>' : ""}${href || has("underline") ? '<w:u w:val="single"/>' : ""}`;
      const run = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${n.type === "hardBreak" ? "<w:br/>" : textXml("w:", n.text ?? "", "word")}</w:r>`;
      return href ? `<w:hyperlink r:id="${this.linkId(href)}">${run}</w:hyperlink>` : run;
    }).join("");
  }
  /** `old`: the paragraph properties of what stood here, kept when the kind of paragraph is the same. */
  private paragraph(node: JSONContent, o: { styleName?: string; num?: { id: number; level: number }; old?: string; bold?: boolean } = {}): string {
    const name = o.styleName ?? (node.type === "heading" ? `heading ${node.attrs?.level ?? 1}` : undefined);
    const props = o.old ?? `${name ? `<w:pStyle w:val="${this.styleId(name)}"/>` : ""}${o.num ? `<w:numPr><w:ilvl w:val="${o.num.level}"/><w:numId w:val="${o.num.id}"/></w:numPr>` : ""}`;
    return `<w:p>${props ? (o.old ? props : `<w:pPr>${props}</w:pPr>`) : ""}${this.runs(node.content, o.bold)}</w:p>`;
  }
  private list(node: JSONContent, depth: number, num: Map<boolean, number>): { line: JSONContent; xml: () => string }[] {
    const ordered = node.type === "orderedList";
    let id = num.get(ordered);
    return (node.content ?? []).flatMap((item) => (item.content ?? []).flatMap((child) => {
      if (child.type === "bulletList" || child.type === "orderedList") return this.list(child, Math.min(8, depth + 1), num);
      return [{ line: child, xml: () => { if (id === undefined) num.set(ordered, (id = this.numId(ordered))); return this.paragraph(child, { num: { id, level: depth } }); } }];
    }));
  }
  private table(node: JSONContent, old?: { item: Item; xml: string }): string {
    const rows = node.content ?? [], taken = new Map<string, { wide: number }>();
    const oldTree = old && xmlTree(old.xml).children[0]!;
    const oldCells = new Map<string, string[]>();
    if (old && oldTree) {
      const oldRows = grid({ xml: old.xml } as Context, oldTree);
      let r = 0;
      for (const { cells } of oldRows) {
        const real = cells.filter((c) => c.merge !== "continue");
        if (!real.length) continue;
        real.forEach((c, i) => { const was = old.item.node.content?.[r]?.content?.[i]; if (was) { const key = JSON.stringify(was); oldCells.set(key, [...(oldCells.get(key) ?? []), outer(old.xml, c.cell)]); } });
        r++;
      }
    }
    let columns = 0;
    const body = rows.map((row) => {
      let at = 0, xml = "", r = rows.indexOf(row);
      const covered = () => { for (let c = taken.get(`${r}/${at}`); c; c = taken.get(`${r}/${at}`)) { xml += `<w:tc><w:tcPr>${c.wide > 1 ? `<w:gridSpan w:val="${c.wide}"/>` : ""}<w:vMerge/></w:tcPr><w:p/></w:tc>`; at += c.wide; } };
      for (const cell of row.content ?? []) {
        covered();
        const wide = Number(cell.attrs?.colspan ?? 1), tall = Number(cell.attrs?.rowspan ?? 1);
        for (let k = 1; k < tall; k++) taken.set(`${r + k}/${at}`, { wide });
        const kept = oldCells.get(JSON.stringify(cell))?.shift();
        if (kept) xml += kept;
        else {
          const inside = (cell.content ?? []).map((p) => this.paragraph(p, { bold: cell.type === "tableHeader" })).join("") || "<w:p/>";
          xml += `<w:tc><w:tcPr>${wide > 1 ? `<w:gridSpan w:val="${wide}"/>` : ""}${tall > 1 ? '<w:vMerge w:val="restart"/>' : ""}</w:tcPr>${inside}</w:tc>`;
        }
        at += wide;
      }
      covered();
      columns = Math.max(columns, at);
      return `<w:tr>${row.content?.every((c) => c.type === "tableHeader") ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${xml}</w:tr>`;
    }).join("");
    if (old) this.lost.add("Some layout of a table you changed (widths, row heights, shading of changed cells)");
    const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`;
    const kept = oldTree && firstKid(oldTree, "tblPr");
    const props = kept ? outer(old!.xml, kept) : `<w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders></w:tblPr>`;
    return `<w:tbl>${props}<w:tblGrid>${`<w:gridCol w:w="${Math.floor(9000 / Math.max(1, columns))}"/>`.repeat(columns)}</w:tblGrid>${body}</w:tbl>`;
  }

  /** New XML for one block; `old` is what stood at this place in the file. */
  block(node: JSONContent, old?: Item): string {
    const same = old && old.node.type === node.type && old.node.attrs?.level === node.attrs?.level;
    if (node.type === "table") return this.table(node, old?.node.type === "table" ? { item: old, xml: old.xml } : undefined);
    if (node.type === "bulletList" || node.type === "orderedList") {
      // Lines that did not change keep their own paragraph; the list keeps the file's numbering.
      const num = new Map<boolean, number>(), before = new Map<string, string[]>();
      if (old && old.node.type === node.type) {
        const tree = xmlTree(old.xml), paragraphs = kids(tree, "p"), lines = this.list(old.node, 0, num);
        const id = paragraphs[0] && firstKid(firstKid(firstKid(paragraphs[0], "pPr"), "numPr"), "numId");
        if (id) num.set(node.type === "orderedList", Number(attrOf(old.xml, id, "val")));
        lines.forEach((l, i) => { const p = paragraphs[i]; if (p) { const key = JSON.stringify(l.line); before.set(key, [...(before.get(key) ?? []), outer(old.xml, p)]); } });
      }
      const out = this.list(node, 0, num).map((l) => before.get(JSON.stringify(l.line))?.shift() ?? l.xml()).join("");
      if (old && [...before.values()].some((left) => left.some(rich))) this.note(old.xml);
      return out;
    }
    const lines = node.type === "blockquote" ? (node.content ?? []) : [node];
    if (lines.some((l) => l.type !== "paragraph" && l.type !== "heading")) {
      // A list or a table inside a quote: each is written by itself.
      return lines.map((l) => this.block(l)).join("");
    }
    if (old && same && lines.length === 1) {
      const patched = patch(old, node);
      if (patched !== null) return patched;
    }
    if (old) this.note(old.xml);
    const tree = old && same ? xmlTree(old.xml).children[0]! : undefined, props = tree && localName(tree.name) === "p" ? firstKid(tree, "pPr") : undefined;
    return lines.map((l) => this.paragraph(l, { old: props && outer(old!.xml, props), styleName: node.type === "blockquote" ? "quote" : undefined })).join("");
  }
  /** What a paragraph that is written anew cannot take along. */
  private note(xml: string): void {
    if (/<w:(drawing|pict|object|footnoteReference|endnoteReference|commentReference|fldSimple|instrText)\b/.test(xml)) this.lost.add("Pictures, footnotes, comments or fields in parts you changed");
    if (/<w:(rFonts|color|sz|highlight|shd|vertAlign|caps|smallCaps|rStyle)\b/.test(xml)) this.lost.add("Fonts, colours and sizes in parts you changed");
    if (/<w:br [^>]*w:type="page"/.test(xml)) this.lost.add("Page breaks in parts you changed");
    if (/<w:sym\b/.test(xml)) this.lost.add("Symbols in parts you changed");
  }
  zip(document: string): Uint8Array {
    const files: Record<string, Uint8Array> = { ...this.source.files };
    for (const [name, xml] of this.changed) files[name] = strToU8(xml);
    files[this.source.part] = strToU8(document);
    return zipSync(files, { level: 6 });
  }
}
const rich = (xml: string) => /<w:(rPr|drawing|pict|fldSimple|instrText|footnoteReference|commentReference)\b/.test(xml);
/** Only the words changed: they are rewritten inside the runs that are there, so the paragraph keeps its look. Null: the formatting changed too. */
function patch(old: Item, node: JSONContent): string | null {
  const words = (n: JSONContent): string => (n.type === "text" ? n.text! : n.type === "hardBreak" ? "\n" : (n.content ?? []).map(words).join(""));
  const marked = (n: JSONContent): string => (n.type === "text" ? (n.marks?.length ? JSON.stringify([n.marks, n.text]) : "") : (n.content ?? []).map(marked).join(""));
  if (marked(old.node) !== marked(node) || words(old.node).includes("\n") || words(node).includes("\n")) return null;
  const p = xmlTree(old.xml).children[0]!;
  if (localName(p.name) !== "p") return null;
  return patchParagraph(old.xml, p, words(node), "word") ?? old.xml;
}

/** `blocks`: the document's top parts as the editor writes them down. `source`: the file they came from, or null for a new one. */
export function writeDocx(source: WordSource | null, blocks: readonly JSONContent[], normal: Normal): { bytes: Uint8Array; lost: string[] } {
  const from = source ?? readDocx(blankPackage(), normal).source;
  const keys = blocks.map((b) => JSON.stringify(b));
  if (source && keys.length === from.items.length && keys.every((k, i) => k === from.items[i]!.key)) return { bytes: from.bytes, lost: [] };
  const match = alignItems(from.items.map((i) => i.key), keys, null, true), writer = new Writer(from);
  const same = (at: number) => { const j = match[at]; return j !== null && j !== undefined && from.items[j]!.key === keys[at] ? j : null; };
  let body = "";
  for (let i = 0; i < blocks.length; i++) {
    const j = match[i] ?? null, old = j === null ? undefined : from.items[j];
    if (old) body += old.before;
    if (old?.group && same(i) === j && Array.from({ length: old.group.size }, (_, k) => same(i + k) === j! + k && from.items[j! + k]!.group?.id === old.group!.id).every(Boolean)) { body += old.group.xml; i += old.group.size - 1; continue; }
    if (old?.group) writer.lost.add("A form field or table of contents you changed becomes plain text");
    body += same(i) !== null ? old!.xml : writer.block(blocks[i]!, old);
  }
  const document = from.xml.slice(0, from.bodyStart) + body + from.tail + from.xml.slice(from.bodyEnd);
  return { bytes: writer.zip(document), lost: [...writer.lost] };
}
