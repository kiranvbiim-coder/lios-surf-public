import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import type { SpreadsheetCell as Cell, SpreadsheetCellStyle as Look, SpreadsheetContent as Workbook, SpreadsheetSheet as Sheet } from "./model";

/**
 * Writes .xlsx (from the old app's fileBridgeXlsx). A file that was opened is patched: only the changed cells are rewritten, so charts, pictures, macros, comments and
 * styles stay byte for byte. What cannot be kept is returned in `lost`, to be said before anything is written.
 */
/* ---------- XML helpers ---------- */

/** Characters XML 1.0 cannot carry at all. */
const FORBIDDEN = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const escapeXml = (value: string) => value.replace(FORBIDDEN, "").replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[char]!);
/** A cell's text as Excel writes it: such a character, and a carriage return, as _xHHHH_; text that only looks like that is marked as text. */
const cellText = (value: string) => escapeXml(value.replace(/_x(?=[0-9A-Fa-f]{4}_)/g, "_x005F_x").replace(FORBIDDEN, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`).replace(/\r/g, "_x000D_"));
const unescapeXml = (value: string) => value.replace(/&(lt|gt|quot|apos|amp);/g, (_match, name: string) => ({ lt: "<", gt: ">", quot: "\"", apos: "'", amp: "&" })[name]!);
const attrOf = (tag: string, name: string): string | null => {
  const match = new RegExp(`\\s${name.replace(":", "\\:")}="([^"]*)"`).exec(tag);
  return match ? unescapeXml(match[1]!) : null;
};
const columnNumber = (letters: string) => [...letters].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0);
const columnLetters = (index: number): string => (index > 26 ? columnLetters(Math.floor((index - 1) / 26)) : "") + String.fromCharCode(65 + ((index - 1) % 26));
const splitRef = (ref: string) => { const match = /^([A-Z]{1,4})(\d+)$/.exec(ref)!; return { col: columnNumber(match[1]!), row: Number(match[2]) }; };

const ERROR_VALUE = /^#(N\/A|DIV\/0!|REF!|NAME\?|NUM!|VALUE!|NULL!)$/;
const NUMBER = /^-?((0|[1-9]\d*)(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/; // "007" is a text: as a number it would lose its zeros
/** More than 15 digits (an account or card number) cannot be held as a number without rounding. */
export const tooLong = (raw: string): boolean => NUMBER.test(raw) && raw.replace(/[eE].*$|^-|\./g, "").replace(/^0+|0+$/g, "").length > 15;
const isNumber = (raw: string) => NUMBER.test(raw) && Number.isFinite(Number(raw)) && !tooLong(raw) && (!/[eE]/.test(raw) || String(Number(raw)) === raw);

/** One cell's XML for a LiOS raw value; `style` is the existing `s` index (kept). Null when the cell becomes empty. */
function cellXml(ref: string, raw: string, style: string | null): string | null {
  const s = style !== null ? ` s="${style}"` : "";
  if (raw === "") return style !== null ? `<c r="${ref}"${s}/>` : null;
  if (raw.startsWith("=") && raw.length > 1) return `<c r="${ref}"${s}><f>${escapeXml(raw.slice(1))}</f></c>`;
  if (isNumber(raw)) return `<c r="${ref}"${s}><v>${raw}</v></c>`;
  if (raw === "TRUE" || raw === "FALSE") return `<c r="${ref}"${s} t="b"><v>${raw === "TRUE" ? 1 : 0}</v></c>`;
  if (ERROR_VALUE.test(raw)) return `<c r="${ref}"${s} t="e"><v>${escapeXml(raw)}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${cellText(raw)}</t></is></c>`;
}

interface XmlCell { ref: string; xml: string; style: string | null; sharedMaster: string | null; sharedChild: string | null }
interface XmlRow { r: number; open: string; cells: XmlCell[]; xml: string; touched: boolean }

function parseCells(inner: string): XmlCell[] {
  const cells: XmlCell[] = [];
  const pattern = /<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g;
  for (const match of inner.matchAll(pattern)) {
    const xml = match[0];
    const open = /^<c\b[^>]*>/.exec(xml)![0];
    const formula = /<f\b[^>]*>/.exec(xml)?.[0] ?? /<f\b[^>]*\/>/.exec(xml)?.[0] ?? null;
    const shared = formula && attrOf(formula, "t") === "shared" ? attrOf(formula, "si") : null;
    const master = shared !== null && attrOf(formula!, "ref") !== null ? shared : null;
    cells.push({ ref: attrOf(open, "r") ?? "", xml, style: attrOf(open, "s"), sharedMaster: master, sharedChild: shared !== null && master === null ? shared : null });
  }
  return cells;
}

function parseRows(sheetData: string): XmlRow[] {
  const rows: XmlRow[] = [];
  for (const match of sheetData.matchAll(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g)) {
    const xml = match[0];
    const open = /^<row\b[^>]*?\/?>/.exec(xml)![0];
    const inner = xml.endsWith("/>") && !xml.includes("</row>") ? "" : xml.slice(open.length, -"</row>".length);
    rows.push({ r: Number(attrOf(open, "r")), open: open.replace(/\/>$/, ">").replace(/\sspans="[^"]*"/, ""), cells: parseCells(inner), xml, touched: false });
  }
  return rows;
}

const cellRaw = (cell: Cell | undefined) => cell?.raw ?? "";

/** Rewrites the changed cells of one worksheet part; returns the new part text. */
function patchSheet(xml: string, before: Sheet | null, after: Sheet, setStyle: (style: string | null, format: string | null, look: Look | undefined) => string | null): string {
  const dataMatch = /<sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/sheetData>)/.exec(xml);
  if (!dataMatch) throw new Error("This worksheet has no cell data section.");
  const rows = parseRows(dataMatch[1] ?? "");
  const byRef = new Map<string, { row: XmlRow; index: number }>();
  for (const row of rows) row.cells.forEach((cell, index) => byRef.set(cell.ref, { row, index }));
  const changed = new Set<string>();
  for (const ref of new Set([...Object.keys(before?.cells ?? {}), ...Object.keys(after.cells)])) {
    const old = before?.cells[ref];
    const next = after.cells[ref];
    // In a sheet the file does not have yet, an empty cell with a look of its own is written too.
    if (cellRaw(old) !== cellRaw(next) || (old?.format ?? null) !== (next?.format ?? null) || (!before && next?.style)) changed.add(ref);
  }
  // Changing a shared-formula master would orphan the cells that share it: write the whole group explicitly.
  const masters = new Set([...changed].map(ref => byRef.get(ref)).filter(Boolean).map(hit => hit!.row.cells[hit!.index]!.sharedMaster).filter((si): si is string => si !== null));
  if (masters.size) for (const row of rows) for (const cell of row.cells) if (cell.sharedChild !== null && masters.has(cell.sharedChild)) changed.add(cell.ref);
  for (const ref of changed) {
    const next = after.cells[ref];
    const hit = byRef.get(ref);
    const existingStyle = hit ? hit.row.cells[hit.index]!.style : null;
    // Looks are written for a sheet new to the file only: in one that was opened, the file's own styles stay as they are.
    const style = (before?.cells[ref]?.format ?? null) !== (next?.format ?? null) || (!before && next?.style) ? setStyle(existingStyle, next?.format ?? null, before ? undefined : next?.style) : existingStyle;
    const xmlCell = cellXml(ref, cellRaw(next), style);
    if (hit) {
      hit.row.touched = true;
      if (xmlCell) hit.row.cells[hit.index] = { ref, xml: xmlCell, style, sharedMaster: null, sharedChild: null };
      else hit.row.cells[hit.index] = { ...hit.row.cells[hit.index]!, xml: "" };
      continue;
    }
    if (!xmlCell) continue;
    const { row: rowNumber, col } = splitRef(ref);
    let row = rows.find(candidate => candidate.r === rowNumber);
    if (!row) {
      row = { r: rowNumber, open: `<row r="${rowNumber}">`, cells: [], xml: "", touched: true };
      const at = rows.findIndex(candidate => candidate.r > rowNumber);
      rows.splice(at < 0 ? rows.length : at, 0, row);
    }
    row.touched = true;
    const cellAt = row.cells.findIndex(candidate => candidate.ref && splitRef(candidate.ref).col > col);
    const cell = { ref, xml: xmlCell, style, sharedMaster: null, sharedChild: null };
    row.cells.splice(cellAt < 0 ? row.cells.length : cellAt, 0, cell);
    for (const [index, entry] of row.cells.entries()) byRef.set(entry.ref, { row, index });
  }
  const body = rows.map(row => {
    if (!row.touched) return row.xml;
    const inner = row.cells.map(cell => cell.xml).join("");
    return inner ? `${row.open}${inner}</row>` : row.open.replace(/>$/, "/>");
  }).join("");
  let result = `${xml.slice(0, dataMatch.index)}<sheetData>${body}</sheetData>${xml.slice(dataMatch.index + dataMatch[0].length)}`;
  // Keep the advisory used-range covering every cell.
  const refs = rows.flatMap(row => row.cells.filter(cell => cell.xml).map(cell => splitRef(cell.ref)));
  if (refs.length) {
    const maxRow = Math.max(...refs.map(ref => ref.row));
    const maxCol = Math.max(...refs.map(ref => ref.col));
    result = result.replace(/<dimension ref="([^"]*)"\s*\/>/, (_whole, ref: string) => {
      const [, end = ref] = ref.split(":");
      const current = /^([A-Z]+)(\d+)$/.exec(end);
      const col = Math.max(maxCol, current ? columnNumber(current[1]!) : 1);
      const row = Math.max(maxRow, current ? Number(current[2]) : 1);
      return `<dimension ref="A1:${columnLetters(col)}${row}"/>`;
    });
  }
  return result;
}

const NEW_SHEET = (cells: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${cells}</sheetData></worksheet>`;

/** A colour in six or three hex digits, or in the rgb way, as the file writes it; null for one said another way. */
const argb = (colour: string): string | null => {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim())?.[1];
  if (hex) return `FF${(hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex).toUpperCase()}`;
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(colour.trim());
  return rgb ? `FF${rgb.slice(1).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("").toUpperCase()}` : null;
};

/** What a new sheet shows above and beside its cells: the rows and columns that stay in view, and the columns' widths (in letters' widths). */
function sheetHead(sheet: Sheet): string {
  const { rows = 0, columns = 0 } = sheet.frozen ?? {};
  const pane = rows || columns
    ? `<sheetViews><sheetView workbookViewId="0"><pane${columns ? ` xSplit="${columns}"` : ""}${rows ? ` ySplit="${rows}"` : ""} topLeftCell="${columnLetters(columns + 1)}${rows + 1}" state="frozen"/></sheetView></sheetViews>`
    : "";
  const cols = Object.entries(sheet.columnWidths ?? {}).filter(([letters, width]) => /^[A-Z]{1,3}$/.test(letters) && width > 0)
    .map(([letters, width]) => ({ at: columnNumber(letters), width: Math.min(255, width) })).sort((a, b) => a.at - b.at)
    .map(({ at, width }) => `<col min="${at}" max="${at}" width="${width}" customWidth="1"/>`).join("");
  return `${pane}${cols ? `<cols>${cols}</cols>` : ""}`;
}

/** Cell styles: reuse or add a `numFmt`, a font and a fill, and a cell style that copies the cell's style with them. */
function formatWriter(files: Record<string, Uint8Array>) {
  const path = "xl/styles.xml";
  let styles = files[path] ? strFromU8(files[path]!) : null;
  const BUILTIN: Record<string, number> = { General: 0, "0": 1, "0.00": 2, "#,##0": 3, "#,##0.00": 4, "0%": 9, "0.00%": 10, "0.00E+00": 11, "mm-dd-yy": 14, "d-mmm-yy": 15, "d-mmm": 16, "mmm-yy": 17 };
  /** The place of `entry` in the list `tag` of the styles, added at its end when it is not there yet. */
  const placeIn = (tag: "fonts" | "fills" | "cellXfs", item: string, entry: string): number | null => {
    const list = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(styles!);
    if (!list) return null;
    const entries = [...list[1]!.matchAll(new RegExp(`<${item}\\b[^>]*?(?:/>|>[\\s\\S]*?</${item}>)`, "g"))].map((match) => match[0]);
    const at = entries.indexOf(entry);
    if (at >= 0) return at;
    const grown = list[0].replace(/count="\d+"/, () => `count="${entries.length + 1}"`).replace(new RegExp(`</${tag}>$`), () => `${entry}</${tag}>`);
    styles = styles!.replace(list[0], () => grown);
    return entries.length;
  };
  const set = (style: string | null, format: string | null, look: Look | undefined): string | null => {
    if (!styles) return style;
    let id = BUILTIN[format ?? "General"];
    if (id === undefined) {
      const existing = [...styles.matchAll(/<numFmt\b[^>]*\/>/g)].find(match => attrOf(match[0], "formatCode") === format);
      if (existing) id = Number(attrOf(existing[0], "numFmtId"));
      else {
        const used = [...styles.matchAll(/numFmtId="(\d+)"/g)].map(match => Number(match[1]));
        id = Math.max(163, ...used) + 1;
        const entry = `<numFmt numFmtId="${id}" formatCode="${escapeXml(format!)}"/>`;
        styles = /<numFmts\b[^>]*>/.test(styles)
          ? styles.replace(/<numFmts\b([^>]*)count="(\d+)"([^>]*)>/, (_m, a: string, count: string, b: string) => `<numFmts${a}count="${Number(count) + 1}"${b}>`).replace(/<\/numFmts>/, () => `${entry}</numFmts>`)
          : styles.replace(/<styleSheet\b[^>]*>/, (head) => `${head}<numFmts count="1">${entry}</numFmts>`);
      }
    }
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
    if (!xfs) return style;
    const entries = [...xfs[1]!.matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map(match => match[0]);
    const template = entries[Number(style ?? 0)] ?? entries[0] ?? "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>";
    let xf = template.replace(/\snumFmtId="\d+"/, "").replace(/^<xf\b/, `<xf numFmtId="${id}"`).replace(/\sapplyNumberFormat="\d"/, "").replace(/^<xf\b/, "<xf applyNumberFormat=\"1\"");
    const colour = look?.color ? argb(look.color) : null, fill = look?.fill ? argb(look.fill) : null;
    const set_ = (name: "fontId" | "fillId", at: number | null, apply: string) => {
      if (at === null) return;
      xf = xf.replace(new RegExp(`\\s(?:${name}|${apply})="\\d+"`, "g"), "").replace(/^<xf\b/, `<xf ${name}="${at}" ${apply}="1"`);
    };
    // In the order the format asks of a font's parts.
    if (look?.bold || look?.italic || look?.underline || colour) set_("fontId", placeIn("fonts", "font", `<font>${look?.bold ? "<b/>" : ""}${look?.italic ? "<i/>" : ""}${look?.underline ? "<u/>" : ""}<sz val="11"/>${colour ? `<color rgb="${colour}"/>` : ""}<name val="Calibri"/></font>`), "applyFont");
    if (fill) set_("fillId", placeIn("fills", "fill", `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor indexed="64"/></patternFill></fill>`), "applyFill");
    if (look?.align) xf = `${xf.replace(/\sapplyAlignment="\d"/, "").replace(/^<xf\b/, "<xf applyAlignment=\"1\"").replace(/\/>$/, ">").replace(/<alignment\b[^>]*\/>|<\/xf>$/g, "")}<alignment horizontal="${look.align}"/></xf>`;
    const next = placeIn("cellXfs", "xf", xf);
    return next === null ? style : String(next);
  };
  return { set, flush: () => { if (styles !== null) files[path] = strToU8(styles); } };
}

export function writeSheetFile(original: Uint8Array | null, base: Workbook | null, next: Workbook): { bytes: Uint8Array; lost: string[] } {
  const files = unzipSync(original ?? newWorkbook(next));
  const unsupported = new Set<string>();
  let workbook = strFromU8(files["xl/workbook.xml"]!);
  const relsPath = "xl/_rels/workbook.xml.rels";
  let rels = strFromU8(files[relsPath]!);
  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\b[^>]*\/>/g)) {
    const target = attrOf(match[0], "Target") ?? "";
    targets.set(attrOf(match[0], "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const fileSheets = [...workbook.matchAll(/<sheet\b[^>]*\/>/g)].map(match => ({ tag: match[0], name: attrOf(match[0], "name") ?? "", part: targets.get(attrOf(match[0], "r:id") ?? "") ?? "" }));
  const formats = formatWriter(files);
  let formulasChanged = false;
  for (const sheet of next.sheets) {
    const before = base?.sheets.find(candidate => candidate.id === sheet.id) ?? null;
    if (before && JSON.stringify(before) === JSON.stringify(sheet)) continue;
    let target = fileSheets.find(candidate => candidate.name === (before?.name ?? sheet.name));
    if (target && before && before.name !== sheet.name) {
      const renamed = target.tag.replace(/\sname="[^"]*"/, () => ` name="${escapeXml(sheet.name)}"`);
      workbook = workbook.replace(target.tag, () => renamed);
      unsupported.add(`Formulas in other sheets that name "${before.name}" were not renamed to "${sheet.name}"`);
    }
    if (!target) {
      // A sheet added in LiOS: a new worksheet part, its relationship, content type and workbook entry.
      const number = Math.max(0, ...Object.keys(files).map(path => Number(/^xl\/worksheets\/sheet(\d+)\.xml$/.exec(path)?.[1] ?? 0))) + 1;
      const part = `xl/worksheets/sheet${number}.xml`;
      const relId = `rIdLios${number}`;
      const sheetId = Math.max(0, ...fileSheets.map(candidate => Number(attrOf(candidate.tag, "sheetId") ?? 0))) + 1;
      files[part] = strToU8(NEW_SHEET(""));
      rels = rels.replace(/<\/Relationships>/, () => `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${number}.xml"/></Relationships>`);
      const types = strFromU8(files["[Content_Types].xml"]!);
      files["[Content_Types].xml"] = strToU8(types.replace(/<\/Types>/, () => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`));
      const tag = `<sheet name="${escapeXml(sheet.name)}" sheetId="${sheetId}" r:id="${relId}"/>`;
      workbook = workbook.replace(/<\/sheets>/, () => `${tag}</sheets>`);
      target = { tag, name: sheet.name, part };
      fileSheets.push(target);
    }
    const had = before && fileSheets.includes(target) ? before : null;
    const partXml = had ? strFromU8(files[target.part]!) : strFromU8(files[target.part]!).replace("<sheetData", () => `${sheetHead(sheet)}<sheetData`);
    const patched = patchSheet(partXml, had, sheet, formats.set);
    if (patched !== strFromU8(files[target.part]!)) {
      files[target.part] = strToU8(patched);
      if (Object.values(sheet.cells).some(cell => cell.raw.startsWith("=")) || Object.values(before?.cells ?? {}).some(cell => cell.raw.startsWith("="))) formulasChanged = true;
    }
    if (before && JSON.stringify(before.names) !== JSON.stringify(sheet.names)) unsupported.add("Changes to named ranges");
    if (before && JSON.stringify(before.columnWidths ?? {}) !== JSON.stringify(sheet.columnWidths ?? {})) unsupported.add("Changes to column widths");
    if (!before && Object.keys(sheet.names).length) unsupported.add("Named ranges");
    // A new sheet keeps its looks, all but a colour written in a way the file has no words for; an opened one keeps the file's own.
    const unkept = before
      ? Object.entries(sheet.cells).some(([ref, cell]) => JSON.stringify(cell.style ?? null) !== JSON.stringify(before.cells[ref]?.style ?? null))
      : Object.values(sheet.cells).some(({ style }) => (style?.color && !argb(style.color)) || (style?.fill && !argb(style.fill)));
    if (unkept) unsupported.add("Bold, italic, colours and alignment that you set");
  }
  for (const sheet of base?.sheets ?? []) if (!next.sheets.some(candidate => candidate.id === sheet.id)) unsupported.add(`Sheet "${sheet.name}" was removed here but stays in the file`);
  if (formulasChanged) {
    // Excel recalculates on open; the calculation chain is rebuilt from the formulas.
    if (files["xl/calcChain.xml"]) {
      delete files["xl/calcChain.xml"];
      rels = rels.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/g, "");
      files["[Content_Types].xml"] = strToU8(strFromU8(files["[Content_Types].xml"]!).replace(/<Override\b[^>]*calcChain[^>]*\/>/g, ""));
    }
    workbook = /<calcPr\b/.test(workbook)
      ? workbook.replace(/<calcPr\b([^>]*?)(\/?)>/, (_m, attrs: string, close: string) => `<calcPr${attrs.replace(/\sfullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"${close}>`)
      : workbook.replace(/<\/workbook>/, "<calcPr fullCalcOnLoad=\"1\"/></workbook>");
  }
  formats.flush();
  files["xl/workbook.xml"] = strToU8(workbook);
  files[relsPath] = strToU8(rels);
  return { bytes: zipSync(files as Zippable, { level: 6 }), lost: [...unsupported] };
}

/** An empty workbook with the sheets' names; their cells and number formats are then written the same way as into an opened file. */
function newWorkbook(content: Workbook): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const sheets = content.sheets;
  sheets.forEach((_sheet, index) => { files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(NEW_SHEET("")); });
  files["xl/styles.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  files["[Content_Types].xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_sheet, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  files["_rels/.rels"] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  files["xl/workbook.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`);
  files["xl/_rels/workbook.xml.rels"] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_sheet, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  return zipSync(files as Zippable, { level: 6 });
}

