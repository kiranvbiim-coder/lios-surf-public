import { unzipSync } from "fflate";
import { lines, noExtras, type Extras, type Slide } from "./model";
import { attrOf, bytesOf, descend, escapeXml, firstKid, kids, localName, outer, paragraphText, partEdit, patchLines, prefixOf, rezip, utf8, xmlTree, type ParagraphRef, type PartEdit, type XmlSpan } from "./xml";

/**
 * A .pptx file and the slides screen. Taken from the old app (LiOS Company, server/fileBridgePptx.ts): saving patches titles, subtitles, bullet lines and speaker notes in
 * place (pictures, charts, tables, masters and themes stay untouched), adds new slides on the file's own layouts, removes deleted slides and reorders the slide list.
 * Reading uses the same places as writing, so what is shown is what is patched. The words and kinds of what stays in the file follow shared/officeImport.ts.
 */

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SLIDE_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
/** What a file may unpack to: a small file can name gigabytes. */
const MOST_UNPACKED = 300 * 1024 * 1024;

interface Rel { id: string; type: string; target: string }
interface Package { files: Map<string, Uint8Array>; relations: Map<string, Rel[]> }

function readPackage(bytes: Uint8Array): Package {
  let total = 0;
  let unpacked: Record<string, Uint8Array>;
  try {
    unpacked = unzipSync(bytes, { filter: (file) => { total += file.originalSize; if (total > MOST_UNPACKED) throw new Error("too large"); return true; } });
  } catch {
    throw new Error("This file cannot be opened as a PowerPoint file. It may be damaged, locked with a password, too large, or in the old .ppt form.");
  }
  const files = new Map(Object.entries(unpacked)), relations = new Map<string, Rel[]>();
  for (const [name, data] of files) {
    const found = /^(.*?)_rels\/([^/]*)\.rels$/.exec(name);
    if (!found) continue;
    const dir = found[1]!, xml = utf8(data);
    relations.set(dir + found[2]!, descend(xmlTree(xml), "Relationship").flatMap((node) => {
      if (attrOf(xml, node, "TargetMode") === "External") return [];
      const target = attrOf(xml, node, "Target") ?? "", parts: string[] = [];
      for (const piece of (target.startsWith("/") ? target.slice(1) : dir + target).split("/")) { if (piece === "..") parts.pop(); else if (piece !== "." && piece !== "") parts.push(piece); }
      return [{ id: attrOf(xml, node, "Id") ?? "", type: attrOf(xml, node, "Type") ?? "", target: parts.join("/") }];
    }));
  }
  return { files, relations };
}

function shapesOf(tree: XmlSpan): XmlSpan[] {
  const found: XmlSpan[] = [];
  for (const item of tree.children) {
    const name = localName(item.name);
    if (name === "grpSp") found.push(...shapesOf(item));
    else if (name === "sp" || name === "graphicFrame" || name === "pic") found.push(item);
    else if (name === "AlternateContent") { const choice = firstKid(item, "Choice") ?? firstKid(item, "Fallback"); if (choice) found.push(...shapesOf(choice)); }
  }
  return found;
}

/** Text places on a slide (or notes page) in the importer's reading order; `empty*` are placeholders with no text yet. */
interface TextPlaces { title: ParagraphRef[]; subtitle: ParagraphRef[]; bullets: ParagraphRef[]; emptyTitle?: ParagraphRef; emptySubtitle?: ParagraphRef; emptyBody?: ParagraphRef }
function textPlaces(edit: PartEdit, notesPage: boolean): TextPlaces {
  const { xml } = edit;
  const places: TextPlaces = { title: [], subtitle: [], bullets: [] };
  const tree = descend(edit.tree, "spTree")[0];
  for (const shape of tree ? shapesOf(tree) : []) {
    if (localName(shape.name) !== "sp") continue;
    const ph = descend(shape, "ph")[0];
    const kind = ph ? attrOf(xml, ph, "type") ?? "body" : null;
    if (notesPage && kind !== "body") continue;
    const box = descend(shape, "txBody")[0];
    const paragraphs = box ? kids(box, "p") : [];
    const refs = paragraphs.filter(p => paragraphText(xml, p).trim()).map(p => ({ p, box }));
    if (!refs.length) {
      const empty = paragraphs[0] && { p: paragraphs[0], box };
      if (kind === "title" || kind === "ctrTitle") places.emptyTitle ??= empty;
      else if (kind === "subTitle") places.emptySubtitle ??= empty;
      else if (kind === "body" || kind === "obj") places.emptyBody ??= empty;
      continue;
    }
    if (!notesPage && (kind === "title" || kind === "ctrTitle") && !places.title.length) { places.title = refs; continue; }
    if (!notesPage && kind === "subTitle" && !places.subtitle.length) { places.subtitle = refs; continue; }
    if (kind === "sldNum" || kind === "dt" || kind === "ftr") continue;
    places.bullets.push(...refs);
  }
  places.bullets = places.bullets.slice(0, 30);
  return places;
}


/** A line break inside a paragraph is read as a space: one line here is one paragraph of the file. */
const texts = (edit: PartEdit, refs: readonly ParagraphRef[]) => refs.map((ref) => paragraphText(edit.xml, ref.p).replace(/[\n\t]+/g, " ").trim());
const split = (value: string) => lines(value.split("\n"));

interface FileSlide { node: XmlSpan; part: string }
/** The presentation part and its slides in the order they are shown. */
function slideList(pkg: Package) {
  const presPart = pkg.relations.get("")?.find((item) => /\/officeDocument$/.test(item.type))?.target ?? "ppt/presentation.xml";
  const data = pkg.files.get(presPart);
  if (!data) throw new Error("This file has no presentation in it, so it is not a PowerPoint file.");
  const pres = partEdit(utf8(data));
  const sldIdLst = descend(pres.tree, "sldIdLst")[0];
  const sldIds = sldIdLst ? kids(sldIdLst, "sldId") : [];
  const rels = pkg.relations.get(presPart) ?? [];
  const slides: FileSlide[] = sldIds.map((node) => {
    const rid = /\s[\w.-]+:id\s*=\s*["']([^"']+)["']/.exec(pres.xml.slice(node.start, node.openEnd))?.[1];
    return { node, part: rels.find((rel) => rel.id === rid && rel.type.endsWith("/slide"))?.target ?? "" };
  }).filter((item) => pkg.files.has(item.part));
  return { presPart, pres, sldIdLst, sldIds, slides };
}

const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml" };
const MOST_PICTURE = 8 * 1024 * 1024;
function dataUrl(bytes: Uint8Array, mime: string): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}

function readSlide(pkg: Package, part: string, position: number): { slide: Slide; extras: Extras } {
  const edit = partEdit(utf8(pkg.files.get(part)!));
  const places = textPlaces(edit, false);
  const title = texts(edit, places.title).join(" ");
  let subtitle = texts(edit, places.subtitle).join("\n"), bullets = texts(edit, places.bullets);
  const centred = descend(edit.tree, "ph").some((ph) => ["ctrTitle", "subTitle"].includes(attrOf(edit.xml, ph, "type") ?? ""));
  const layout: Slide["layout"] = (centred || (position === 0 && !bullets.length)) && bullets.length <= 1 ? "title" : "bullets";
  if (layout === "title" && bullets.length && !subtitle) { subtitle = bullets.join("\n"); bullets = []; }

  const extras = noExtras(), rels = pkg.relations.get(part) ?? [];
  if (/<(?:[\w.-]+:)?sld\b[^>]*?\sshow\s*=\s*["'](?:0|false)["']/.test(edit.xml)) extras.hidden = true;
  for (const rel of rels) {
    if (!rel.type.endsWith("/image")) continue;
    const mime = PICTURES[rel.target.slice(rel.target.lastIndexOf(".") + 1).toLowerCase()], data = pkg.files.get(rel.target);
    if (mime && data && data.length <= MOST_PICTURE) extras.pictures.push(dataUrl(data, mime));
    else extras.others.push("A picture that cannot be shown here");
  }
  for (const table of descend(edit.tree, "tbl")) extras.tables.push(kids(table, "tr").map((row) => kids(row, "tc").map((cell) => descend(cell, "p").map((p) => paragraphText(edit.xml, p)).join(" ").trim())));
  if (rels.some((rel) => rel.type.endsWith("/chart"))) extras.others.push("A chart");
  if (rels.some((rel) => /\/(video|audio|media)$/.test(rel.type))) extras.others.push("Sound or video");
  if (rels.some((rel) => /\/diagramData$/.test(rel.type))) extras.others.push("A diagram");

  const notesPart = rels.find((rel) => rel.type.endsWith("/notesSlide"))?.target, notesData = notesPart ? pkg.files.get(notesPart) : undefined;
  const notesEdit = notesData ? partEdit(utf8(notesData)) : null;
  const notes = notesEdit ? texts(notesEdit, textPlaces(notesEdit, true).bullets).join("\n") : "";
  return { slide: { id: `f${position}`, layout, title, subtitle, bullets, notes }, extras };
}

export interface ReadDeck { slides: Slide[]; extras: Map<string, Extras>; notes: string[] }
export function readDeckFile(bytes: Uint8Array): ReadDeck {
  const pkg = readPackage(bytes), slides: Slide[] = [], extras = new Map<string, Extras>(), notes = new Set<string>();
  slideList(pkg).slides.forEach((file, position) => {
    const read = readSlide(pkg, file.part, position);
    slides.push(read.slide);
    extras.set(read.slide.id, read.extras);
    if (read.slide.bullets.length >= 30) notes.add("Only the first 30 lines of a slide are shown; the others stay in the file.");
  });
  notes.add("The file's own design is not drawn here. It stays in the file.");
  return { slides, extras, notes: [...notes] };
}

interface FileSlide { node: XmlSpan; part: string }

/** Everything one write changes in the package. */
class DeckWriter {
  readonly notes = new Set<string>();
  readonly changed = new Map<string, Uint8Array | null>();
  readonly presRels: PartEdit;
  readonly types: PartEdit;
  private nextRel: number;
  private nextSlideNumber: number;
  private nextSlideId: number;

  constructor(readonly pkg: Package, readonly presPart: string, readonly presRelsPart: string, readonly pres: PartEdit, sldIds: readonly XmlSpan[]) {
    this.presRels = partEdit(utf8(pkg.files.get(presRelsPart) ?? new Uint8Array()));
    this.types = partEdit(utf8(pkg.files.get("[Content_Types].xml") ?? new Uint8Array()));
    this.nextRel = 1 + Math.max(0, ...[...this.presRels.xml.matchAll(/\bId="rId(\d+)"/g)].map(match => Number(match[1])));
    this.nextSlideNumber = 1 + Math.max(0, ...[...pkg.files.keys()].map(name => Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0)));
    this.nextSlideId = Math.max(255, ...sldIds.map(node => Number(/\sid="(\d+)"/.exec(outer(pres.xml, node))?.[1] ?? 0))) + 1;
  }

  edit(part: string): PartEdit | null {
    const bytes = this.pkg.files.get(part);
    return bytes ? partEdit(utf8(bytes)) : null;
  }

  save(part: string, edit: PartEdit) { if (edit.edits.size) this.changed.set(part, bytesOf(edit.edits.apply(edit.xml))); }

  /** Writes one text field: existing paragraphs are patched; an empty placeholder takes new text; otherwise noted. */
  field(edit: PartEdit, refs: readonly ParagraphRef[], empty: ParagraphRef | undefined, next: readonly string[], what: string) {
    const old = texts(edit, refs);
    if (JSON.stringify(old) === JSON.stringify(next)) return;
    if (refs.some((ref, i) => /\n/.test(paragraphText(edit.xml, ref.p).trim()) && !next.includes(old[i]!))) this.notes.add("A line break inside a changed line was not kept.");
    if (refs.length) patchLines(edit, refs, old, next, "drawing", "both");
    else if (empty) patchLines(edit, [empty], [""], next, "drawing", "both");
    else if (next.length) this.notes.add(`${what} added where the slide has no text box were not written.`);
  }

  patchSlide(file: FileSlide, current: Slide, next: Slide, position: number) {
    const textSame = current.title === next.title && current.subtitle === next.subtitle && JSON.stringify(current.bullets) === JSON.stringify(lines(next.bullets));
    if (!textSame) {
      const edit = this.edit(file.part)!;
      const places = textPlaces(edit, false);
      if (current.layout === "title" && places.bullets.length && !places.subtitle.length) { places.subtitle = places.bullets; places.bullets = []; }
      const matches = texts(edit, places.title).join(" ") === current.title && texts(edit, places.subtitle).join("\n") === current.subtitle && JSON.stringify(texts(edit, places.bullets)) === JSON.stringify(current.bullets);
      if (!matches) this.notes.add(`Slide ${position} could not be matched line by line, so its text changes were not written.`);
      else {
        if (current.title !== next.title) this.field(edit, places.title, places.emptyTitle, next.title.trim() ? [next.title.trim()] : [], "Titles");
        if (current.subtitle !== next.subtitle) this.field(edit, places.subtitle, places.emptySubtitle ?? (current.layout === "title" ? places.emptyBody : undefined), split(next.subtitle), "Subtitles");
        if (JSON.stringify(current.bullets) !== JSON.stringify(lines(next.bullets))) this.field(edit, places.bullets, places.emptyBody, lines(next.bullets), "Bullets");
        this.save(file.part, edit);
      }
    }
    if (split(current.notes).join("\n") === split(next.notes).join("\n")) return;
    const notesPart = this.pkg.relations.get(file.part)?.find(rel => rel.type.endsWith("/notesSlide"))?.target;
    const notesEdit = notesPart ? this.edit(notesPart) : null;
    if (!notesPart || !notesEdit) { this.notes.add("Speaker notes added to a slide without a notes page were not written."); return; }
    const places = textPlaces(notesEdit, true);
    if (texts(notesEdit, places.bullets).join("\n") !== current.notes) { this.notes.add(`Speaker notes on slide ${position} could not be matched, so they were not written.`); return; }
    this.field(notesEdit, places.bullets, places.emptyBody, split(next.notes), "Speaker notes");
    this.save(notesPart, notesEdit);
  }

  removeSlide(file: FileSlide) {
    const rid = attrOf(this.pres.xml, file.node, "id");
    const relsRoot = this.presRels.tree.children.find(node => localName(node.name) === "Relationships");
    const rel = relsRoot && kids(relsRoot, "Relationship").find(node => attrOf(this.presRels.xml, node, "Id") === rid);
    if (rel) this.presRels.edits.remove(rel);
    const number = /\sid="(\d+)"/.exec(outer(this.pres.xml, file.node))?.[1];
    for (const entry of descend(this.pres.tree, "sldId")) if (!/:id\s*=/.test(this.pres.xml.slice(entry.start, entry.openEnd)) && attrOf(this.pres.xml, entry, "id") === number) this.pres.edits.remove(entry);
    const notesPart = this.pkg.relations.get(file.part)?.find(item => item.type.endsWith("/notesSlide"))?.target;
    for (const part of [file.part, notesPart]) {
      if (!part) continue;
      this.changed.set(part, null);
      this.changed.set(part.replace(/([^/]+)$/, "_rels/$1.rels"), null);
      const typesRoot = this.types.tree.children.find(node => localName(node.name) === "Types");
      const override = typesRoot && kids(typesRoot, "Override").find(node => attrOf(this.types.xml, node, "PartName") === `/${part}`);
      if (override) this.types.edits.remove(override);
    }
  }

  /** Picks the file's own layout for a new slide: a title layout for title slides, else a content layout. */
  layoutFor(title: boolean, fallback: string | undefined): string | undefined {
    const layouts = [...this.pkg.files.keys()].filter(name => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(name));
    const typeOf = (name: string) => /<[\w.-]*:?sldLayout\b[^>]*?\stype="(\w+)"/.exec(utf8(this.pkg.files.get(name)!))?.[1];
    const wanted = title ? ["title"] : ["obj", "tx", "twoObj", "titleOnly"];
    for (const type of wanted) { const found = layouts.find(name => typeOf(name) === type); if (found) return found; }
    // A layout that says no type is told by what it has places for: before the slide before it, which may be a title slide.
    const has = (name: string) => { const xml = utf8(this.pkg.files.get(name)!); return descend(xmlTree(xml), "ph").map(node => attrOf(xml, node, "type") ?? "body"); };
    const fits = layouts.find(name => { const kinds = has(name); return title ? kinds.includes("ctrTitle") : kinds.includes("title") && kinds.some(kind => kind === "body" || kind === "obj"); });
    if (fits) return fits;
    return fallback ?? layouts[0];
  }

  /** A new slide on the file's layout; returns its slide-list entry, or null when the file has nothing to build on. */
  addSlide(slide: Slide, fallbackLayout: string | undefined, sldIdName: string, rPrefix: string): string | null {
    const layout = this.layoutFor(slide.layout === "title", fallbackLayout);
    const typesRoot = this.types.tree.children.find(node => localName(node.name) === "Types");
    const relsRoot = this.presRels.tree.children.find(node => localName(node.name) === "Relationships");
    if (!layout || !typesRoot || !relsRoot) { this.notes.add("New slides could not be added to this PowerPoint file."); return null; }
    const layoutXml = utf8(this.pkg.files.get(layout)!);
    const phs = descend(xmlTree(layoutXml), "ph").map(node => ({ type: attrOf(layoutXml, node, "type") ?? "body", tag: `<p:ph${outer(layoutXml, node).replace(/^<[^\s/>]+/, "").replace(/\s*\/?>[\s\S]*$/, "")}/>` }));
    const ph = (...types: string[]) => phs.find(item => types.includes(item.type))?.tag;
    let id = 1;
    const shape = (tag: string, name: string, items: readonly string[]) => `<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${tag}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${items.length ? items.map(text => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escapeXml(text)}</a:t></a:r></a:p>`).join("") : "<a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>"}</p:txBody></p:sp>`;
    const isTitle = slide.layout === "title";
    const titleTag = (isTitle ? ph("ctrTitle", "title") : ph("title", "ctrTitle")) ?? `<p:ph type="${isTitle ? "ctrTitle" : "title"}"/>`;
    const bodyLines = isTitle ? (slide.subtitle ? split(slide.subtitle) : lines(slide.bullets)) : slide.bullets;
    const bodyTag = (isTitle ? ph("subTitle", "body", "obj") : ph("body", "obj")) ?? (isTitle ? `<p:ph type="subTitle" idx="1"/>` : `<p:ph idx="1"/>`);
    if (!isTitle && slide.subtitle.trim()) this.notes.add("Subtitles on new content slides were not written.");
    if (split(slide.notes).length) this.notes.add("Speaker notes on new slides were not written.");
    const number = this.nextSlideNumber++;
    const part = `ppt/slides/slide${number}.xml`;
    this.changed.set(part, bytesOf(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shape(titleTag, "Title", slide.title.trim() ? [slide.title.trim()] : [])}${shape(bodyTag, "Content", bodyLines)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`));
    this.changed.set(`ppt/slides/_rels/slide${number}.xml.rels`, bytesOf(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../${layout.replace(/^ppt\//, "")}"/></Relationships>`));
    this.types.edits.insert(typesRoot.closeStart, `<Override PartName="/${part}" ContentType="${SLIDE_TYPE}"/>`);
    const rid = `rId${this.nextRel++}`;
    const presDir = this.presPart.replace(/[^/]+$/, "");
    this.presRels.edits.insert(relsRoot.closeStart, `<Relationship Id="${rid}" Type="${REL}/slide" Target="${part.startsWith(presDir) ? part.slice(presDir.length) : `/${part}`}"/>`);
    return `<${sldIdName} id="${this.nextSlideId++}" ${rPrefix}id="${rid}"/>`;
  }
}

/**
 * The opened file with the slides as they are now. `original` is the file as it was first read and is always what is patched, so that a deleted slide that was brought back
 * keeps its design and pictures. A slide's id `f<n>` is its place in that file. `lost` says what the file cannot take.
 */
export function patchDeckFile(original: Uint8Array, next: readonly Slide[]): { bytes: Uint8Array; lost: string[] } {
  if (!next.length) throw new Error("A presentation needs at least one slide.");
  const pkg = readPackage(original);
  const { presPart, pres, sldIdLst, sldIds, slides: fileSlides } = slideList(pkg);
  const current = fileSlides.map((file, position) => readSlide(pkg, file.part, position).slide);
  const writer = new DeckWriter(pkg, presPart, presPart.replace(/([^/]+)$/, "_rels/$1.rels"), pres, sldIds);
  const match = next.map((slide) => { const at = current.findIndex((c) => c.id === slide.id); return at < 0 ? null : at; });
  const kept = new Set(match);
  fileSlides.forEach((file, index) => { if (!kept.has(index)) writer.removeSlide(file); });
  const sample = sldIds[0] ? outer(pres.xml, sldIds[0]) : "";
  const sldIdName = sldIds[0]?.name ?? `${prefixOf(sldIdLst?.name ?? "p:sldIdLst")}sldId`;
  const rPrefix = /\s([\w.-]+:)id\s*=/.exec(sample)?.[1] ?? "r:";
  const order: string[] = [];
  let lastLayout: string | undefined;
  next.forEach((slide, index) => {
    const at = match[index];
    if (at === null || at === undefined) {
      const entry = sldIdLst ? writer.addSlide(slide, lastLayout, sldIdName, rPrefix) : null;
      if (!sldIdLst) writer.notes.add("New slides could not be added to this PowerPoint file.");
      if (entry) order.push(entry);
      return;
    }
    const file = fileSlides[at]!;
    lastLayout = pkg.relations.get(file.part)?.find((rel) => rel.type.endsWith("/slideLayout"))?.target;
    order.push(outer(pres.xml, file.node));
    writer.patchSlide(file, current[at]!, slide, index + 1);
  });
  // A slide entry that could not be read keeps its place at the end of the list.
  const inList = new Set(fileSlides.map((file) => file.node));
  order.push(...sldIds.filter((node) => !inList.has(node)).map((node) => outer(pres.xml, node)));
  if (sldIdLst && order.join("") !== sldIds.map((node) => outer(pres.xml, node)).join("")) {
    if (sldIds.length) pres.edits.replace(sldIds[0]!.start, sldIds[sldIds.length - 1]!.end, order.join(""));
    else if (sldIdLst.openEnd === sldIdLst.end) pres.edits.replace(sldIdLst.start, sldIdLst.end, `<${sldIdLst.name}>${order.join("")}</${sldIdLst.name}>`);
    else pres.edits.insert(sldIdLst.closeStart, order.join(""));
  }
  writer.save(presPart, pres);
  writer.save(writer.presRelsPart, writer.presRels);
  writer.save("[Content_Types].xml", writer.types);
  return { bytes: writer.changed.size ? rezip(pkg.files, writer.changed) : original, lost: [...writer.notes] };
}
