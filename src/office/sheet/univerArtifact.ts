import type { ICellData, IWorkbookData, LocaleType } from "@univerjs/presets";
import type { SpreadsheetCell, SpreadsheetCellStyle, SpreadsheetContent } from "./model";
import type { IDefinedNameMapItem } from "@univerjs/engine-formula";

const CELL_REF = /^([A-Z]{1,4})([1-9][0-9]{0,6})$/;
// DefinedNameDataController's native workbook resource, not a separate name store.
const SHEET_DEFINED_NAME_PLUGIN = "SHEET_DEFINED_NAME_PLUGIN";

function coordinates(ref: string): { row: number; column: number } {
  const match = CELL_REF.exec(ref);
  if (!match) throw new Error(`Invalid spreadsheet cell reference: ${ref}`);
  let column = 0;
  for (const character of match[1]!) column = column * 26 + character.charCodeAt(0) - 64;
  return { row: Number(match[2]) - 1, column: column - 1 };
}

function reference(row: number, column: number): string {
  let letters = "";
  for (let value = column + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    letters = String.fromCharCode(65 + (value - 1) % 26) + letters;
  }
  return `${letters}${row + 1}`;
}

function normalizedDecimal(raw: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw)!;
  let digits = `${match[2]}${match[3] ?? ""}`.replace(/^0+/, "");
  if (!digits) return "0";
  let exponent = Number(match[4] ?? 0) - (match[3]?.length ?? 0);
  const zeros = /0+$/.exec(digits)?.[0].length ?? 0;
  digits = digits.slice(0, digits.length - zeros);
  exponent += zeros;
  return `${match[1]}${digits}e${exponent}`;
}

function namedReference(sheetName: string, target: string): string {
  if (!/^\$?[A-Z]{1,4}\$?[1-9]\d{0,6}(?::\$?[A-Z]{1,4}\$?[1-9]\d{0,6})?$/.test(target)) return target;
  const absolute = target.replace(/\$?([A-Z]+)\$?(\d+)/g, (_match, column: string, row: string) => `$${column}$${row}`);
  return `'${sheetName.replaceAll("'", "''")}'!${absolute}`;
}

/** Univer's cell style object (font, size, colour, weight, fill, alignment, number format). */
export type UniverCellStyle = NonNullable<Exclude<ICellData["s"], string>>;

/**
 * A saved cell (exact raw text, number format and LiOS style) as Univer cell data; also used by the live Sheet binding.
 * `base` is the house cell style (LiOS Grid, ink): written into every cell, because a cell with its own style object
 * (a number format, a bold heading) otherwise fell back to Univer's Arial instead of the workbook default (T18).
 */
export function toUniverCellData(raw: string, format: string | null, style?: SpreadsheetCellStyle, base?: UniverCellStyle): ICellData {
  const cell: ICellData = raw.startsWith("=") ? { f: raw } : { v: raw, t: 1 };
  if (!raw.startsWith("=") && format !== "@") {
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) {
      const value = Number(raw);
      // Number is only a projection when its decimal serialization reproduces the exact source value.
      if (Number.isFinite(value) && normalizedDecimal(raw) === normalizedDecimal(String(value))) {
        cell.v = value;
        cell.t = 2;
      }
    } else if (/^(?:true|false)$/i.test(raw)) {
      cell.v = raw.toLowerCase() === "true";
      cell.t = 3;
    }
  }
  const s: UniverCellStyle = {
    ...(base ?? {}),
    ...(format ? { n: { pattern: format } } : {}),
    ...(style?.bold ? { bl: 1 as const } : {}),
    ...(style?.italic ? { it: 1 as const } : {}),
    ...(style?.underline ? { ul: { s: 1 as const } } : {}),
    ...(style?.color ? { cl: { rgb: style.color } } : {}),
    ...(style?.fill ? { bg: { rgb: style.fill } } : {}),
    ...(style?.align ? { ht: style.align === "left" ? 1 : style.align === "center" ? 2 : 3 } : {}),
  };
  if (Object.keys(s).length) cell.s = s;
  return cell;
}

/** The number format to save for a pattern read back from Univer (its default General means none). */
export function savedNumberFormat(pattern: string | null | undefined): string | null {
  return !pattern || pattern === "General" ? null : pattern;
}

/**
 * Owner decision Q44: an unformatted number that does not fit its column shows like Excel's General — fewer decimals
 * first (0.27907), scientific only when no rounding fits. Univer goes straight to scientific (2.7907E-01; installed
 * beta.43 showed 1/3 as 3.3333E-01). `fits(n)` says whether n, shown as General, fits the column. Returns the rounded
 * value to display, or null to leave Univer's display alone. Display only: saved values and formulas are untouched.
 */
export function generalDisplayValue(value: number, fits: (shown: number) => boolean): number | null {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e15 || fits(value)) return null;
  for (let decimals = 14; decimals >= 0; decimals--) {
    const rounded = Number(value.toFixed(decimals));
    if (rounded === 0 && value !== 0) return null;
    if (rounded !== value && fits(rounded)) return rounded;
  }
  return null;
}

/** The selected-cell inspector and immutable saves share the same exact-raw conversion. */
export function fromUniverCellData(cell: ICellData | null, priorCell: SpreadsheetCell | undefined, format: string | null): SpreadsheetCell {
  const source = priorCell ? toUniverCellData(priorCell.raw, priorCell.format) : null;
  const raw = cell?.f ?? (cell?.v === undefined || cell.v === null ? "" : String(cell.v));
  const unchanged = source && (source.f ?? null) === (cell?.f ?? null)
    && (cell?.f || source.v === cell?.v);
  return { ...priorCell, raw: unchanged ? priorCell!.raw : raw, format };
}

/** The sheet as Univer's rows and columns. */
export function toUniverWorkbookProjection(content: SpreadsheetContent, base?: UniverCellStyle): IWorkbookData {
  const sheets: IWorkbookData["sheets"] = {};
  const definedNames: IDefinedNameMapItem = Object.create(null);
  for (const sheet of content.sheets) {
    const cellData: Record<number, Record<number, ICellData>> = {};
    for (const [ref, cell] of Object.entries(sheet.cells)) {
      const { row, column } = coordinates(ref);
      if (row >= sheet.rowCount || column >= sheet.columnCount) throw new Error(`Cell ${ref} exceeds worksheet dimensions.`);
      (cellData[row] ??= {})[column] = toUniverCellData(cell.raw, cell.format, cell.style, base);
    }
    // Column widths are stored in Excel characters; Univer wants pixels (≈7 px per character plus padding).
    const columnData = Object.fromEntries(Object.entries(sheet.columnWidths ?? {}).map(([letters, chars]) => [coordinates(`${letters}1`).column, { w: Math.round(chars * 7 + 10) }]));
    const freeze = sheet.frozen ? { xSplit: sheet.frozen.columns, ySplit: sheet.frozen.rows, startRow: sheet.frozen.rows, startColumn: sheet.frozen.columns } : undefined;
    // Never smaller than a wide screen (3440 by 1440): a sheet of a few columns would end in white.
    sheets[sheet.id] = { id: sheet.id, name: sheet.name, rowCount: Math.max(sheet.rowCount, 100), columnCount: Math.max(sheet.columnCount, 40), cellData, columnData, ...(freeze ? { freeze } : {}) };
    for (const [name, target] of Object.entries(sheet.names)) {
      const id = JSON.stringify([sheet.id, name]);
      definedNames[id] = { id, name, localSheetId: sheet.id, formulaOrRefString: namedReference(sheet.name, target) };
    }
  }
  return {
    id: "lios-workbook", name: "Sheet", appVersion: "1.0.0-rc.0", locale: "enUS" as LocaleType,
    styles: {}, sheetOrder: content.sheets.map((sheet) => sheet.id), sheets,
    resources: [{ name: SHEET_DEFINED_NAME_PLUGIN, data: JSON.stringify(definedNames) }],
  };
}

/** Save edits through the existing immutable P4 revision API. Preserve original raw text and name maps when values are unchanged. */
export function fromUniverWorkbookSnapshot(snapshot: IWorkbookData, original: SpreadsheetContent, activeSheetId: string): SpreadsheetContent {
  const resource = snapshot.resources?.find((item) => item.name === SHEET_DEFINED_NAME_PLUGIN);
  const namesBySheet = new Map<string, Record<string, string>>();
  if (resource) {
    const definedNames: unknown = JSON.parse(resource.data || "{}");
    if (!definedNames || typeof definedNames !== "object" || Array.isArray(definedNames)) throw new Error("Invalid defined-name resource.");
    for (const id of snapshot.sheetOrder) namesBySheet.set(id, Object.create(null));
    for (const candidate of Object.values(definedNames)) {
      const name = candidate as Partial<IDefinedNameMapItem[string]> | null;
      if (!name || typeof name.name !== "string" || typeof name.formulaOrRefString !== "string" ||
          typeof name.localSheetId !== "string" || !namesBySheet.has(name.localSheetId)) {
        throw new Error("Defined name has unsupported worksheet scope.");
      }
      const owner = snapshot.sheets[name.localSheetId]!;
      const qualified = /^(?:'((?:[^']|'')+)'|([^'!\[\]]+))!(.+)$/.exec(name.formulaOrRefString);
      const targetSheet = qualified ? qualified[1]?.replaceAll("''", "'") ?? qualified[2] : null;
      const localRange = qualified?.[3];
      const target = targetSheet === owner.name && localRange &&
        /^\$?[A-Z]{1,4}\$?[1-9]\d{0,6}(?::\$?[A-Z]{1,4}\$?[1-9]\d{0,6})?$/.test(localRange)
        ? localRange.replaceAll("$", "") : name.formulaOrRefString;
      const names = namesBySheet.get(name.localSheetId)!;
      if (Object.keys(names).some((key) => key.toLowerCase() === name.name!.toLowerCase())) throw new Error("Duplicate defined name in worksheet scope.");
      names[name.name] = target;
    }
  }
  const sheets = snapshot.sheetOrder.map((id) => {
    const sheet = snapshot.sheets[id];
    if (!sheet) throw new Error(`Workbook is missing worksheet ${id}.`);
    const prior = original.sheets.find((candidate) => candidate.id === id);
    const cells: SpreadsheetContent["sheets"][number]["cells"] = {};
    const matrix = sheet.cellData as Record<string, Record<string, ICellData | null>> | undefined;
    for (const [rowText, rowData] of Object.entries(matrix ?? {})) {
      const row = Number(rowText);
      if (!Number.isInteger(row) || row < 0) throw new Error("Invalid worksheet row index.");
      for (const [columnText, cell] of Object.entries(rowData)) {
        if (!cell) continue;
        const column = Number(columnText);
        if (!Number.isInteger(column) || column < 0) throw new Error("Invalid worksheet column index.");
        if (row >= (sheet.rowCount ?? prior?.rowCount ?? 100) || column >= (sheet.columnCount ?? prior?.columnCount ?? 26)) {
          throw new Error(`Univer cell at row ${row + 1}, column ${column + 1} exceeds worksheet dimensions; no P4 revision was saved.`);
        }
        const ref = reference(row, column);
        const priorCell = prior?.cells[ref];
        const style = typeof cell.s === "string" ? snapshot.styles[cell.s] : cell.s;
        const converted = fromUniverCellData(cell, priorCell, savedNumberFormat(style?.n?.pattern));
        // Provenance comes only from the canonical baseline at this sheet/ref, never donor cell metadata.
        // A cleared source-linked value retains historical lineage without reviving its captured raw.
        if (converted.raw || converted.format || converted.lineage) cells[ref] = converted;
      }
    }
    for (const [ref, cell] of Object.entries(prior?.cells ?? {})) {
      if (!cell.lineage || cells[ref]) continue;
      const { row, column } = coordinates(ref);
      if (row < (sheet.rowCount ?? prior!.rowCount) && column < (sheet.columnCount ?? prior!.columnCount)) {
        cells[ref] = { ...cell, raw: "", format: null };
      }
    }
    return { id, name: sheet.name ?? prior?.name ?? "Sheet", cells, names: namesBySheet.get(id) ?? prior?.names ?? {}, rowCount: sheet.rowCount ?? prior?.rowCount ?? 100, columnCount: sheet.columnCount ?? prior?.columnCount ?? 26,
      ...(prior?.columnWidths ? { columnWidths: prior.columnWidths } : {}), ...(prior?.frozen ? { frozen: prior.frozen } : {}) };
  });
  return { ...original, sheets, activeSheetId };
}
