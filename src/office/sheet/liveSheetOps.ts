import { remapFormulaRefs } from "./formulaRefs";
import { joinPath, splitPath, type LiveFlat, type LiveOpInput } from "./liveDoc";
import {
  a1Of, axisExtension, axisIdAt, axisIndexOf, cellKey, columnIndex, makeAxis, mapAxisIndex, parseA1, parseCellKey, sheetAxesOf,
  type LiveAxis, type SheetAxisName,
} from "./liveSheet";

/**
 * LW-O1 Sheet operations over the live form (stable row/column ids, `shared/liveSheet.ts`). They produce region
 * operations for the one live write path: the server compiles the agent's and composer's Sheet edits with them, and the
 * Sheet renderer turns a person's edits (typing, row/column insert and delete) into the same operations. Formulas follow
 * the rows and columns they point at: inserting a row moves references below it, deleting one turns them into #REF!.
 */

export type SheetAxes = Map<string, { rows: LiveAxis; cols: LiveAxis }>;
export interface SheetState { flat: LiveFlat; axes: SheetAxes; names: Map<string, string>; byName: Map<string, string> }

/** Sheets of a flat live view with their axes; `baseOf` reads each list's persisted base from the live document. */
export function sheetState(flat: LiveFlat, baseOf: (listPath: string) => number = () => 0): SheetState {
  const names = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const sheetId of flat.lists.get("sheets") ?? []) {
    const name = String(flat.leaves.get(joinPath(joinPath("sheets", sheetId), "name")) ?? sheetId);
    names.set(sheetId, name);
    byName.set(name.toLowerCase(), sheetId);
  }
  return { flat, axes: sheetAxesOf(flat.lists, baseOf), names, byName };
}

const sheetPath = (sheetId: string, ...rest: string[]) => rest.reduce((path, segment) => joinPath(path, segment), joinPath("sheets", sheetId));

/** Formula cells (and defined names) of every sheet: path → text. */
function formulaRegions(state: SheetState): Array<{ path: string; sheetId: string; raw: string; name: boolean }> {
  const out: Array<{ path: string; sheetId: string; raw: string; name: boolean }> = [];
  for (const [path, value] of state.flat.leaves) {
    const parts = splitPath(path);
    if (parts[0] !== "sheets" || !parts[1]) continue;
    if (parts[2] === "cells" && parts.length === 4 && value && typeof value === "object" && typeof (value as { raw?: unknown }).raw === "string" && (value as { raw: string }).raw.trim().startsWith("=")) {
      out.push({ path, sheetId: parts[1], raw: (value as { raw: string }).raw, name: false });
    } else if (parts[2] === "names" && parts.length === 4 && typeof value === "string") {
      out.push({ path, sheetId: parts[1], raw: value, name: true });
    }
  }
  return out;
}

/** Rewrites formulas written against `from` axes (one or more sheets) so they point at the same rows/columns in `to`. */
export function remapSheetFormula(raw: string, hostSheetId: string, state: SheetState, from: SheetAxes, to: SheetAxes): string {
  const named = raw.trim().startsWith("=");
  const text = named ? raw : `=${raw}`;
  const out = remapFormulaRefs(text, (sheet, axis, index, edge) => {
    const sheetId = sheet === null ? hostSheetId : state.byName.get(sheet.toLowerCase());
    const before = sheetId ? from.get(sheetId) : undefined;
    const after = sheetId ? to.get(sheetId) : undefined;
    if (!before || !after) return index;
    const key = axis === "row" ? "rows" : "cols";
    return mapAxisIndex(before[key], after[key], index, edge);
  });
  return named ? out : out.slice(1);
}

/** Operations that rewrite every formula and defined name whose references moved between two axis states. */
function remapAllOps(state: SheetState, after: SheetAxes, skip: ReadonlySet<string> = new Set()): LiveOpInput[] {
  const ops: LiveOpInput[] = [];
  for (const region of formulaRegions(state)) {
    if (skip.has(region.path)) continue;
    const next = remapSheetFormula(region.raw, region.sheetId, state, state.axes, after);
    if (next === region.raw) continue;
    ops.push({ op: "set", path: region.path, value: region.name ? next : { ...(state.flat.leaves.get(region.path) as object), raw: next } });
  }
  return ops;
}

/** Ids appended so a position exists, as insert operations (positional ids two editors agree on). */
function extendOps(sheetId: string, axisName: SheetAxisName, axis: LiveAxis, index: number): LiveOpInput[] {
  return axisExtension(axis, index).map(id => ({ op: "insert" as const, path: sheetPath(sheetId, axisName), value: { id } }));
}

export class SheetOpError extends Error {}

function axesOf(state: SheetState, sheetId: string) {
  const axes = state.axes.get(sheetId);
  if (!axes) throw new SheetOpError(`No sheet "${sheetId}". Sheets: ${[...state.names].map(([id, name]) => `${name} (${id})`).join(", ")}.`);
  return axes;
}

/**
 * Cell writes by A1 address (value null clears the cell). `read` are the axes the caller saw when it chose the addresses
 * (default: now); addresses and formula references are carried over to where those rows/columns are now.
 */
export function sheetCellOps(state: SheetState, sheetId: string, cells: Readonly<Record<string, Record<string, unknown> | null>>, read: SheetAxes = state.axes): { ops: LiveOpInput[]; moved: Array<{ from: string; to: string }>; gone: string[] } {
  const now = axesOf(state, sheetId);
  const then = read.get(sheetId) ?? now;
  const ops: LiveOpInput[] = [];
  const moved: Array<{ from: string; to: string }> = [];
  const gone: string[] = [];
  let rows = now.rows;
  let cols = now.cols;
  for (const [ref, cell] of Object.entries(cells)) {
    const at = parseA1(ref);
    if (!at) throw new SheetOpError(`"${ref}" is not a cell address such as B5.`);
    const row = mapAxisIndex(then.rows, now.rows, at.row);
    const col = mapAxisIndex(then.cols, now.cols, at.col);
    if (row === null || col === null) { gone.push(ref.toUpperCase()); continue; }
    if (row !== at.row || col !== at.col) moved.push({ from: ref.toUpperCase(), to: a1Of(row, col) });
    if (cell === null) {
      const path = row < rows.ids.length && col < cols.ids.length ? sheetPath(sheetId, "cells", cellKey(rows.ids[row]!, cols.ids[col]!)) : null;
      if (path && state.flat.leaves.has(path)) ops.push({ op: "delete", path });
      continue;
    }
    if (row >= rows.ids.length) { ops.push(...extendOps(sheetId, "rows", rows, row)); rows = makeAxis([...rows.ids, ...axisExtension(rows, row)], rows.base); }
    if (col >= cols.ids.length) { ops.push(...extendOps(sheetId, "cols", cols, col)); cols = makeAxis([...cols.ids, ...axisExtension(cols, col)], cols.base); }
    const path = sheetPath(sheetId, "cells", cellKey(axisIdAt(rows, row), axisIdAt(cols, col)));
    const raw = typeof cell.raw === "string" && read !== state.axes ? remapSheetFormula(cell.raw, sheetId, state, read, state.axes) : cell.raw;
    ops.push({ op: "set", path, value: { format: null, ...cell, raw } });
  }
  return { ops, moved, gone };
}

/** The current cell at an A1 address (or undefined). */
export function sheetCellAt(state: SheetState, sheetId: string, ref: string): Record<string, unknown> | undefined {
  const axes = state.axes.get(sheetId);
  const at = parseA1(ref);
  if (!axes || !at || at.row >= axes.rows.ids.length || at.col >= axes.cols.ids.length) return undefined;
  return state.flat.leaves.get(sheetPath(sheetId, "cells", cellKey(axes.rows.ids[at.row]!, axes.cols.ids[at.col]!))) as Record<string, unknown> | undefined;
}

/** Every filled cell of a sheet by A1 address. */
export function sheetCells(state: SheetState, sheetId: string): Map<string, Record<string, unknown>> {
  const axes = axesOf(state, sheetId);
  const prefix = `${sheetPath(sheetId, "cells")}/`;
  const out = new Map<string, Record<string, unknown>>();
  for (const [path, value] of state.flat.leaves) {
    if (!path.startsWith(prefix)) continue;
    const key = parseCellKey(splitPath(path).at(-1)!);
    if (!key) continue;
    const row = axisIndexOf(axes.rows, key.rowId);
    const col = axisIndexOf(axes.cols, key.colId);
    if (row >= 0 && col >= 0) out.set(a1Of(row, col), value as Record<string, unknown>);
  }
  return out;
}

/**
 * Insert or delete rows/columns: new ids (inserts) or removed ids and their cells (deletes), and every formula and
 * name across the workbook rewritten to follow. `at` is 0-based; `count` ≥ 1.
 */
export function sheetStructureOps(state: SheetState, sheetId: string, axisName: SheetAxisName, change: "insert" | "delete", at: number, count: number, newId: () => string): LiveOpInput[] {
  const axes = axesOf(state, sheetId);
  const axis = axes[axisName];
  const ops: LiveOpInput[] = [];
  const last = change === "insert" ? at - 1 : at + count - 1;
  // Make the touched positions real ids first (positions past the list keep their positional ids).
  const extended = last >= axis.ids.length ? makeAxis([...axis.ids, ...axisExtension(axis, last)], axis.base) : axis;
  if (extended !== axis) ops.push(...extendOps(sheetId, axisName, axis, last));
  let afterIds: string[];
  if (change === "insert") {
    const fresh = Array.from({ length: count }, newId);
    let after: string | null = at === 0 ? null : extended.ids[at - 1]!;
    for (const id of fresh) { ops.push({ op: "insert", path: sheetPath(sheetId, axisName), value: { id }, after }); after = id; }
    afterIds = [...extended.ids.slice(0, at), ...fresh, ...extended.ids.slice(at)];
  } else {
    const removed = new Set(extended.ids.slice(at, at + count));
    for (const id of removed) ops.push({ op: "delete", path: sheetPath(sheetId, axisName, id) });
    const cellsPrefix = `${sheetPath(sheetId, "cells")}/`;
    for (const path of state.flat.leaves.keys()) {
      if (!path.startsWith(cellsPrefix)) continue;
      const key = parseCellKey(splitPath(path).at(-1)!);
      if (key && removed.has(axisName === "rows" ? key.rowId : key.colId)) ops.push({ op: "delete", path });
    }
    if (axisName === "cols") for (const id of removed) if (state.flat.leaves.has(sheetPath(sheetId, "columnWidths", id))) ops.push({ op: "delete", path: sheetPath(sheetId, "columnWidths", id) });
    afterIds = extended.ids.filter(id => !removed.has(id));
  }
  const after = new Map(state.axes);
  after.set(sheetId, { ...axes, [axisName]: makeAxis(afterIds, extended.base) });
  const deleted = new Set(ops.filter(op => op.op === "delete").map(op => op.path));
  ops.push(...remapAllOps({ ...state, axes: new Map(state.axes).set(sheetId, { ...axes, [axisName]: extended }) }, after, deleted));
  // Keep the declared size covering the data.
  const countKey = axisName === "rows" ? "rowCount" : "columnCount";
  const declared = Number(state.flat.leaves.get(sheetPath(sheetId, countKey)) ?? (axisName === "rows" ? 100 : 26));
  const limit = axisName === "rows" ? 100_000 : 10_000;
  const nextCount = change === "insert" ? Math.min(limit, declared + count) : Math.max(1, declared - count, afterIds.length);
  if (nextCount !== declared) ops.push({ op: "set", path: sheetPath(sheetId, countKey), value: nextCount });
  return ops;
}

/** Column letter (or 1-based row number) → 0-based index for structure edits. */
export function axisPosition(axisName: SheetAxisName, label: string | number): number {
  if (axisName === "rows") {
    const row = Number(label);
    if (!Number.isInteger(row) || row < 1) throw new SheetOpError(`Row "${label}" is not a row number (1, 2, …).`);
    return row - 1;
  }
  const letters = String(label).toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(letters)) throw new SheetOpError(`Column "${label}" is not a column letter (A, B, …).`);
  return columnIndex(letters);
}
