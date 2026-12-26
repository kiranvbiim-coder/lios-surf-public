import * as XLSX from "xlsx";
import { quiet } from "../../failed";
import type { SpreadsheetCell, SpreadsheetContent } from "./model";

/**
 * Reads .xlsx and .csv files (from the old app's spreadsheetArtifactImport). Values, formulas, number formats, names and column widths are shown and edited; everything
 * else stays in the file untouched (see xlsxWrite.ts) and is named in `notes` so the person knows it is there although the sheet does not show it.
 */
const MAX_SHEETS = 50, MAX_ROWS = 100_000, MAX_COLUMNS = 10_000, MAX_CELLS = 200_000;
const RESERVED = /^_xlnm\./i;
type WithFiles = XLSX.WorkBook & { files?: Record<string, unknown>; vbaraw?: unknown };

export class SheetFileError extends Error {}
const refuse = (why: string): never => { throw new SheetFileError(why); };

export function readSheetFile(name: string, bytes: Uint8Array): { content: SpreadsheetContent; notes: string[] } {
  const csv = /\.csv$/i.test(name);
  let book!: XLSX.WorkBook;
  try {
    // A CSV without a mark is read as UTF-8 when it is valid UTF-8; else SheetJS guesses from the bytes.
    let text: string | null = null;
    if (csv) try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch (cause) { quiet("not UTF-8: SheetJS reads the bytes itself")(cause); }
    book = XLSX.read(text ?? bytes, { type: text === null ? "array" : "string", cellFormula: true, sheetStubs: true, cellNF: true, cellDates: false, cellStyles: true, raw: true, bookFiles: true, bookVBA: true });
  } catch (cause) { throw new SheetFileError("This file could not be read. Check that it is an Excel (.xlsx) or CSV file.", { cause }); }
  if (!book.SheetNames.length || book.SheetNames.length > MAX_SHEETS) refuse(`A file with 1 to ${MAX_SHEETS} sheets can be opened.`);

  const names = book.SheetNames.map(() => ({}) as Record<string, string>);
  const notes = new Set<string>();
  for (const defined of book.Workbook?.Names ?? []) {
    if (RESERVED.test(defined.Name)) { notes.add("print areas and filters"); continue; }
    const qualified = /^(?:'((?:[^']|'')+)'|([^'![\]]+))!(.+)$/.exec(defined.Ref);
    const target = qualified ? book.SheetNames.indexOf(qualified[1]?.replaceAll("''", "'") ?? qualified[2]!) : defined.Sheet ?? -1;
    const range = (qualified ? qualified[3]! : defined.Ref).replaceAll("$", "");
    const owner = defined.Sheet ?? target;
    if (target < 0 || !names[owner] || !/^[A-Z]{1,4}[1-9]\d{0,6}(?::[A-Z]{1,4}[1-9]\d{0,6})?$/.test(range)) { notes.add("some named ranges"); continue; }
    names[owner]![defined.Name] = owner === target ? range : defined.Ref;
  }

  let total = 0;
  const sheets = book.SheetNames.map((sheetName, index) => {
    const ws = book.Sheets[sheetName] ?? refuse(`The sheet "${sheetName}" could not be read.`);
    const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
    const rowCount = (range?.e.r ?? 0) + 1, columnCount = (range?.e.c ?? 0) + 1;
    if (rowCount > MAX_ROWS || columnCount > MAX_COLUMNS) refuse(`The sheet "${sheetName}" is too large to open (at most ${MAX_ROWS} rows and ${MAX_COLUMNS} columns).`);
    const cells: Record<string, SpreadsheetCell> = {};
    for (const [ref, found] of Object.entries(ws)) {
      if (ref.startsWith("!")) continue;
      const cell = found as XLSX.CellObject;
      const raw = cell.f ? `=${cell.f}` : cell.v === undefined || cell.v === null ? "" : cell.t === "b" ? (cell.v ? "TRUE" : "FALSE") : cell.t === "e" ? cell.w ?? String(cell.v) : String(cell.v);
      const format = typeof cell.z === "string" && cell.z && cell.z !== "General" ? cell.z : null;
      if (!raw && !format) continue;
      if (++total > MAX_CELLS) refuse(`This file has more than ${MAX_CELLS} filled cells, too many to open here.`);
      cells[ref] = { raw, format };
    }
    const widths: Record<string, number> = {};
    (ws["!cols"] ?? []).forEach((col, at) => { if (col?.wch && at < MAX_COLUMNS) widths[XLSX.utils.encode_col(at)] = Math.min(255, col.wch); });
    return { id: `sheet-${index + 1}`, name: sheetName, cells, names: names[index]!, rowCount: Math.max(100, rowCount), columnCount: Math.max(26, columnCount), ...(Object.keys(widths).length ? { columnWidths: widths } : {}) };
  });

  const parts = Object.keys((book as WithFiles).files ?? {}).map((p) => p.replaceAll("\\", "/").toLowerCase());
  const has = (mark: string) => parts.some((p) => p.includes(mark));
  if (has("xl/charts/")) notes.add("charts");
  if (has("xl/pivottables/") || has("xl/pivotcache")) notes.add("pivot tables");
  if (has("xl/externallinks/")) notes.add("links to other workbooks");
  if (has("vbaproject.bin") || (book as WithFiles).vbaraw) notes.add("macros (never run)");
  if (has("xl/media/")) notes.add("pictures");
  if (has("xl/comments") || has("xl/threadedcomments")) notes.add("comments");
  const styles = (book as { Styles?: { Fonts?: unknown[]; Fills?: unknown[] } }).Styles;
  if ((styles?.Fonts?.length ?? 0) > 1 || (styles?.Fills?.length ?? 0) > 2) notes.add("colours and fonts");
  const view = (book.Workbook as { WBView?: Array<{ activeTab?: number }> } | undefined)?.WBView?.[0]?.activeTab ?? 0;
  const manual = (book.Workbook as { CalcPr?: { calcMode?: string } } | undefined)?.CalcPr?.calcMode === "manual";
  return { content: { kind: "spreadsheet", sheets, activeSheetId: sheets[view]?.id ?? sheets[0]!.id, calculationMode: manual ? "manual" : "automatic" }, notes: [...notes] };
}
