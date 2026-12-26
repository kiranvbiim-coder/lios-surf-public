/**
 * LW-O1 Sheet live form. Saved Sheets address cells by A1 position; the live document instead gives every row and column
 * a stable identity, so a row inserted by one editor never changes which cell another editor (or the AI) is writing:
 *
 *   sheets/<sheetId>/rows   keyed list of {id}   one id per row, in order (only as far as the last used row)
 *   sheets/<sheetId>/cols   keyed list of {id}   one id per column, in order
 *   sheets/<sheetId>/cells/<rowId>.<colId>        the cell (a region)
 *   sheets/<sheetId>/columnWidths/<colId>
 *
 * Rows that were never inserted or moved carry positional ids `n<k>`; positions past the end of the list are identified
 * as `n<k>` too (k = position − length + base), so two editors extending the same sheet at the same time produce the same
 * ids and merge. `base` (the next positional number) is derived from the ids and persisted on the list container when
 * ids are removed. Inserted rows/columns get random ids. Saved versions stay plain A1 content (`sheetFromLiveForm`).
 */

export const SHEET_AXES = ["rows", "cols"] as const;
export type SheetAxisName = typeof SHEET_AXES[number];
const A1 = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/;
const LETTERS = /^[A-Z]{1,3}$/;
const AXIS_PATH = /^sheets\/[^/]+\/(rows|cols)$/;

export const isSheetAxisPath = (path: string) => AXIS_PATH.test(path);
export const positionalId = (k: number) => `n${k}`;
const positionalIndex = (id: string) => { const match = /^n(\d+)$/.exec(id); return match ? Number(match[1]) : -1; };

export function columnIndex(letters: string): number {
  return [...letters].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1;
}
export function columnLetters(index: number): string {
  let out = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}
export function parseA1(ref: string): { row: number; col: number } | null {
  const match = A1.exec(ref.toUpperCase());
  return match ? { row: Number(match[2]) - 1, col: columnIndex(match[1]!) } : null;
}
export const a1Of = (row: number, col: number) => `${columnLetters(col)}${row + 1}`;

const CELL_PATH = /^sheets\/([^/]+)\/cells\/([A-Z]{1,3}[1-9][0-9]{0,6})(?:\/.*)?$/;
const RANGE_END = /^([A-Z]{0,3})([0-9]{0,7})$/;
/**
 * 8.18: whether a cell path as reads show it (`sheets/s1/cells/C3`) lies inside a requested range region — the region a
 * person's Sheet selection publishes: `sheets/s1/cells/B2:D9`, `$B$2:$D$9`, whole columns `B:D` or whole rows `2:5`.
 */
export function sheetRangeContains(region: string, path: string): boolean {
  const cell = CELL_PATH.exec(path);
  const wanted = /^sheets\/([^/]+)\/cells\/([^/]+)$/.exec(region);
  if (!cell || !wanted || cell[1] !== wanted[1]) return false;
  const ends = wanted[2]!.replace(/\$/g, "").toUpperCase().split(":");
  if (ends.length > 2) return false;
  const parsed = ends.map(end => RANGE_END.exec(end));
  if (parsed.some(end => !end || (!end[1] && !end[2]))) return false;
  const at = parseA1(cell[2]!)!;
  const [first, last = first] = parsed as RegExpExecArray[];
  const bound = (index: 1 | 2, value: (match: RegExpExecArray) => number, position: number) => {
    if (!first![index] || !last![index]) return !first![index] && !last![index];
    const [low, high] = [value(first!), value(last!)].sort((left, right) => left - right);
    return position >= low! && position <= high!;
  };
  return bound(1, match => columnIndex(match[1]!), at.col) && bound(2, match => Number(match[2]) - 1, at.row);
}

/** Next positional number of an axis: past every positional id it holds and never below the persisted base. */
export function axisBase(ids: readonly string[], stored = 0): number {
  let max = -1;
  for (const id of ids) max = Math.max(max, positionalIndex(id));
  return Math.max(stored, max + 1);
}

export interface LiveAxis { ids: readonly string[]; base: number; at: ReadonlyMap<string, number> }
export function makeAxis(ids: readonly string[], storedBase = 0): LiveAxis {
  return { ids, base: axisBase(ids, storedBase), at: new Map(ids.map((id, index) => [id, index])) };
}
/** Identity of the row/column at a 0-based position (positions past the list are positional ids). */
export const axisIdAt = (axis: LiveAxis, index: number) => (index < axis.ids.length ? axis.ids[index]! : positionalId(index - axis.ids.length + axis.base));
/** Position of an identity, or -1 when that row/column was deleted. */
export function axisIndexOf(axis: LiveAxis, id: string): number {
  const at = axis.at.get(id);
  if (at !== undefined) return at;
  const k = positionalIndex(id);
  return k >= axis.base ? axis.ids.length + k - axis.base : -1;
}
/** Positional ids that extend the list so position `index` exists. */
export function axisExtension(axis: LiveAxis, index: number): string[] {
  const out: string[] = [];
  for (let position = axis.ids.length; position <= index; position += 1) out.push(axisIdAt(axis, position));
  return out;
}
/** Maps a position from one axis state to another (null when the row/column no longer exists). */
export function mapAxisIndex(from: LiveAxis, to: LiveAxis, index: number, edge: "single" | "start" | "end" = "single"): number | null {
  const direct = axisIndexOf(to, axisIdAt(from, index));
  if (direct >= 0) return direct;
  if (edge === "single") return null;
  // A range end that was deleted shrinks to the nearest surviving row/column inside the range.
  const step = edge === "start" ? 1 : -1;
  for (let probe = index + step, guard = 0; probe >= 0 && guard < 100_000; probe += step, guard += 1) {
    const found = axisIndexOf(to, axisIdAt(from, probe));
    if (found >= 0) return found;
    if (probe >= from.ids.length && edge === "start") return null;
  }
  return null;
}

export const cellKey = (rowId: string, colId: string) => `${rowId}.${colId}`;
export function parseCellKey(key: string): { rowId: string; colId: string } | null {
  const dot = key.indexOf(".");
  return dot > 0 && dot < key.length - 1 && !A1.test(key) ? { rowId: key.slice(0, dot), colId: key.slice(dot + 1) } : null;
}

type Plain = Record<string, unknown>;
const isPlain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value);
const idList = (value: unknown): string[] | null => (Array.isArray(value) && value.every(item => isPlain(item) && typeof item.id === "string") ? value.map(item => (item as { id: string }).id) : null);

/** True when a sheet object is already in live form. */
export const isLiveSheet = (sheet: unknown) => isPlain(sheet) && Array.isArray(sheet.rows) && Array.isArray(sheet.cols);

/**
 * A1 sheet → live form. `idsOf(axis, length)` may supply the ids to reuse (the live document's, when they still line up);
 * missing ids continue positionally.
 */
export function sheetToLiveForm(sheet: Plain, idsOf?: (axis: SheetAxisName, length: number) => readonly string[] | null): Plain {
  if (isLiveSheet(sheet)) return sheet;
  const cells = isPlain(sheet.cells) ? sheet.cells : {};
  const widths = isPlain(sheet.columnWidths) ? sheet.columnWidths : null;
  let rows = 0;
  let cols = 0;
  for (const ref of Object.keys(cells)) { const at = parseA1(ref); if (at) { rows = Math.max(rows, at.row + 1); cols = Math.max(cols, at.col + 1); } }
  for (const letters of Object.keys(widths ?? {})) if (LETTERS.test(letters)) cols = Math.max(cols, columnIndex(letters) + 1);
  const ids = (axis: SheetAxisName, length: number) => {
    const given = [...(idsOf?.(axis, length) ?? [])].slice(0, length);
    const known = makeAxis([...given]);
    for (let position = given.length; position < length; position += 1) given.push(axisIdAt(known, position));
    return given;
  };
  const rowIds = ids("rows", rows);
  const colIds = ids("cols", cols);
  const liveCells: Plain = {};
  for (const [ref, cell] of Object.entries(cells)) {
    const at = parseA1(ref);
    liveCells[at ? cellKey(rowIds[at.row]!, colIds[at.col]!) : ref] = cell;
  }
  const { cells: _cells, columnWidths: _widths, ...rest } = sheet;
  return {
    ...rest,
    rows: rowIds.map(id => ({ id })),
    cols: colIds.map(id => ({ id })),
    cells: liveCells,
    ...(widths ? { columnWidths: Object.fromEntries(Object.entries(widths).map(([letters, width]) => [LETTERS.test(letters) ? colIds[columnIndex(letters)]! : letters, width])) } : {}),
  };
}

/** Live sheet → A1 sheet (cells of deleted rows/columns are dropped; stray A1 keys are kept as written). */
export function sheetFromLiveForm(sheet: Plain): Plain {
  if (!isLiveSheet(sheet)) return sheet;
  const rows = makeAxis(idList(sheet.rows) ?? []);
  const cols = makeAxis(idList(sheet.cols) ?? []);
  const cells: Plain = {};
  for (const [key, cell] of Object.entries(isPlain(sheet.cells) ? sheet.cells : {})) {
    const parsed = parseCellKey(key);
    if (!parsed) { if (A1.test(key)) cells[key] = cell; continue; }
    const row = axisIndexOf(rows, parsed.rowId);
    const col = axisIndexOf(cols, parsed.colId);
    if (row >= 0 && col >= 0) cells[a1Of(row, col)] = cell;
  }
  const { rows: _rows, cols: _cols, cells: _cells, columnWidths, ...rest } = sheet;
  const widths = isPlain(columnWidths) ? Object.fromEntries(Object.entries(columnWidths).flatMap(([key, width]) => {
    if (LETTERS.test(key)) return [[key, width]];
    const col = axisIndexOf(cols, key);
    return col >= 0 ? [[columnLetters(col), width]] : [];
  })) : undefined;
  return { ...rest, cells, ...(widths ? { columnWidths: widths } : {}) };
}

/** Whole spreadsheet content → live form (`idsOf` gets the axis list path, e.g. `sheets/s1/rows`). */
export function spreadsheetToLiveForm(content: Plain, idsOf?: (listPath: string, length: number) => readonly string[] | null): Plain {
  if (!Array.isArray(content.sheets)) return content;
  return { ...content, sheets: content.sheets.map(sheet => (isPlain(sheet) ? sheetToLiveForm(sheet, idsOf && typeof sheet.id === "string" ? (axis, length) => idsOf(`sheets/${escape(sheet.id as string)}/${axis}`, length) : undefined) : sheet)) };
}
export function spreadsheetFromLiveForm(content: Plain): Plain {
  return Array.isArray(content.sheets) ? { ...content, sheets: content.sheets.map(sheet => (isPlain(sheet) ? sheetFromLiveForm(sheet) : sheet)) } : content;
}
const escape = (segment: string) => segment.replace(/~/g, "~0").replace(/\//g, "~1");

/** Axes of every sheet in a flat live view: sheetId → rows/cols. `baseOf` reads the persisted base of a list. */
export function sheetAxesOf(lists: ReadonlyMap<string, readonly string[]>, baseOf: (listPath: string) => number = () => 0): Map<string, { rows: LiveAxis; cols: LiveAxis }> {
  const out = new Map<string, { rows: LiveAxis; cols: LiveAxis }>();
  for (const sheetId of lists.get("sheets") ?? []) {
    const at = (axis: SheetAxisName) => `sheets/${escape(sheetId)}/${axis}`;
    out.set(sheetId, { rows: makeAxis(lists.get(at("rows")) ?? [], baseOf(at("rows"))), cols: makeAxis(lists.get(at("cols")) ?? [], baseOf(at("cols"))) });
  }
  return out;
}

/**
 * A region as people read it: `sheets/s1/cells/<rowId>.<colId>` → `sheets/s1/cells/B5`, column widths by letter.
 * Other regions are unchanged.
 */
export function presentSheetRegion(region: string, axes: ReadonlyMap<string, { rows: LiveAxis; cols: LiveAxis }>): string {
  const match = /^sheets\/([^/]+)\/(cells|columnWidths)\/(.+)$/.exec(region);
  if (!match) return region;
  const sheet = axes.get(match[1]!.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (!sheet) return region;
  if (match[2] === "columnWidths") {
    const col = axisIndexOf(sheet.cols, match[3]!);
    return col >= 0 ? `sheets/${match[1]}/columnWidths/${columnLetters(col)}` : region;
  }
  const key = parseCellKey(match[3]!);
  if (!key) return region;
  const row = axisIndexOf(sheet.rows, key.rowId);
  const col = axisIndexOf(sheet.cols, key.colId);
  return row >= 0 && col >= 0 ? `sheets/${match[1]}/cells/${a1Of(row, col)}` : `sheets/${match[1]}/cells/(deleted)`;
}
