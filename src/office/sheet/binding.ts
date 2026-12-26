import type * as Y from "yjs";
import type { FWorkbook, FWorksheet } from "@univerjs/preset-sheets-core";
import type { FUniver } from "@univerjs/core/facade";
import { defaultTheme } from "@univerjs/presets";
import { mergeWorksheetSnapshotWithDefault, type ICellData, type ICommandInfo, type IDisposable, type IRange, type IStyleData, type IWorkbookData, type IWorksheetData } from "@univerjs/core";
import { applyLiveOpsToDoc, flattenLive, joinPath, LIVE_ROOT, liveListBase, newLiveId, splitPath, type LiveFlat, type LiveOpInput } from "./liveDoc";
import { a1Of, axisIndexOf, parseA1, parseCellKey, type LiveAxis, type SheetAxisName } from "./liveSheet";
import { sheetCellAt, sheetCellOps, sheetCells, sheetState, sheetStructureOps, type SheetState } from "./liveSheetOps";
import type { SpreadsheetCell, SpreadsheetCellStyle } from "./model";
import { fromUniverCellData, savedNumberFormat, toUniverCellData } from "./univerArtifact";

/**
 * Univer ↔ the live sheet (from the old app's UniverLiveBinding). A person's edits become region operations on stable row and column ids; changes from the other writer
 * (the AI) are put into Univer directly: not on the person's undo stack and not echoed back. An inserted row never changes which cell another writer is writing.
 */
const MUTATION = {
  values: "sheet.mutation.set-range-values",
  insertRow: "sheet.mutation.insert-row",
  removeRows: "sheet.mutation.remove-rows",
  insertCol: "sheet.mutation.insert-col",
  removeCol: "sheet.mutation.remove-col",
  moveRows: "sheet.mutation.move-rows",
  moveCols: "sheet.mutation.move-columns",
  insertSheet: "sheet.mutation.insert-sheet",
  removeSheet: "sheet.mutation.remove-sheet",
  renameSheet: "sheet.mutation.set-worksheet-name",
  orderSheet: "sheet.mutation.set-worksheet-order",
} as const;
const CELL_PATH = /^sheets\/[^/]+\/cells\//;
const POSITIONAL = /^n\d+$/;

const readState = (root: Y.Map<unknown>): SheetState => sheetState(flattenLive(root), path => liveListBase(root, path));
const cellLeaves = (flat: LiveFlat) => new Map([...flat.leaves].filter(([path]) => CELL_PATH.test(path)).map(([path, value]) => [path, JSON.stringify(value)]));
/** The text Univer holds for a cell: its formula, else its value. */
const univerRaw = (cell: ICellData | null | undefined) => cell?.f ?? (cell?.v === undefined || cell.v === null ? "" : String(cell.v));
const liveCellData = (value: unknown): ICellData => {
  const cell = (value ?? {}) as { raw?: unknown; format?: unknown; style?: unknown };
  const format = typeof cell.format === "string" && cell.format ? cell.format : null;
  const style = cell.style && typeof cell.style === "object" ? cell.style as SpreadsheetCellStyle : undefined;
  const data = toUniverCellData(String(cell.raw ?? ""), format, style);
  const own = typeof data.s === "object" && data.s ? data.s : {};
  // No format clears a number format Univer still holds (a null style field is removed when styles merge).
  return { p: null, f: null, si: null, ...data, s: { ...own, ...(format ? {} : { n: null }) } };
};

/** The colour the cell editor writes into every typed cell. It is the grid's own ink, not a choice of the person's. */
const EDITOR_INK = defaultTheme.gray[900].toUpperCase();
/** The part of a Univer cell style the live sheet keeps, in the sheet's own words. */
const styleOf = (s: IStyleData | null | undefined): SpreadsheetCellStyle => ({
  ...(s?.bl ? { bold: true } : {}), ...(s?.it ? { italic: true } : {}), ...(s?.ul?.s ? { underline: true } : {}),
  ...(s?.cl?.rgb && s.cl.rgb.toUpperCase() !== EDITOR_INK ? { color: s.cl.rgb } : {}), ...(s?.bg?.rgb ? { fill: s.bg.rgb } : {}),
  ...(s?.ht ? { align: s.ht === 1 ? "left" as const : s.ht === 2 ? "center" as const : "right" as const } : {}),
});

/** Mutations that change nothing a file keeps: the binding says nothing about them. */
const QUIET = /^(sheet|data-validation|formula|doc)\.mutation\.(set-range-values|set-worksheet-row-height|set-worksheet-row-auto-height|set-formula|set-array-formula|set-selection|set-worksheet-active|rich-text)/;
const HANDLED = new Set<string>(Object.values(MUTATION));

export interface SheetBinding { dispose: () => void }

/**
 * Binds the open workbook to the live document. `onOutside` names what another writer just changed (`sheetId`, A1) so it can be marked; `onNotKept` is told once when the
 * person changes something that the live sheet does not carry (widths, borders, merged cells), so that saving can say so.
 */
export function bindSheet({ book, univer, doc, onError, onOutside, onNotKept }: {
  book: FWorkbook; univer: FUniver; doc: Y.Doc; onError: (message: string) => void; onOutside: (changed: { sheetId: string; ref: string }[]) => void; onNotKept: () => void;
}): SheetBinding {
  const root = doc.getMap<unknown>(LIVE_ROOT);
  const origin = { source: "lios-sheet-renderer" };
  const unitId = book.getId();
  let state = readState(root);
  let known = cellLeaves(state.flat);
  let applying = false;
  const mutate = (id: string, params: object) => univer.syncExecuteCommand(id, { unitId, ...params });
  const writeCell = (sheet: FWorksheet, row: number, col: number, value: unknown) => {
    // AI cells past the sheet's size grow it first, so they are visible.
    if (value && row >= sheet.getMaxRows()) sheet.setRowCount(row + 1);
    if (value && col >= sheet.getMaxColumns()) sheet.setColumnCount(col + 1);
    mutate(MUTATION.values, { subUnitId: sheet.getSheetId(), cellValue: { [row]: { [col]: value ? liveCellData(value) : null } } });
  };
  const fullRange = (sheet: FWorksheet, axis: SheetAxisName, index: number): IRange => (axis === "rows"
    ? { startRow: index, endRow: index, startColumn: 0, endColumn: sheet.getMaxColumns() - 1 }
    : { startRow: 0, endRow: sheet.getMaxRows() - 1, startColumn: index, endColumn: index });
  const mirrorAxis = (sheet: FWorksheet, axis: SheetAxisName, before: LiveAxis, after: LiveAxis) => {
    const removed = before.ids.flatMap((id, index) => (after.at.has(id) ? [] : [index])).reverse();
    for (const index of removed) mutate(axis === "rows" ? MUTATION.removeRows : MUTATION.removeCol, { subUnitId: sheet.getSheetId(), range: fullRange(sheet, axis, index) });
    // Positional ids only extend the list; random ids are inserted rows/columns.
    after.ids.forEach((id, index) => {
      if (!before.at.has(id) && !POSITIONAL.test(id)) mutate(axis === "rows" ? MUTATION.insertRow : MUTATION.insertCol, { subUnitId: sheet.getSheetId(), range: fullRange(sheet, axis, index) });
    });
  };
  const placeCell = (next: SheetState, path: string, value: unknown) => {
    const [, sheetId, , key] = splitPath(path);
    const parsed = key ? parseCellKey(key) : null;
    const axes = sheetId ? next.axes.get(sheetId) : undefined;
    const sheet = sheetId ? book.getSheetBySheetId(sheetId) : null;
    if (!parsed || !axes || !sheet) return;
    const row = axisIndexOf(axes.rows, parsed.rowId), col = axisIndexOf(axes.cols, parsed.colId);
    if (row >= 0 && col >= 0) writeCell(sheet, row, col, value);
  };
  const push = (ops: LiveOpInput[]) => {
    if (!ops.length) return;
    try { applyLiveOpsToDoc(doc, "spreadsheet", ops, origin); }
    catch (cause) { onError(cause instanceof Error ? cause.message : "Your change could not be written to the live Sheet."); }
  };
  /** A person's cells, read back from Univer, as live cell writes (unchanged cells are skipped). */
  const pushCells = (sheetId: string, positions: Array<{ row: number; col: number }>) => {
    const sheet = book.getSheetBySheetId(sheetId);
    if (!sheet) return;
    const cells: Record<string, Record<string, unknown> | null> = {};
    for (const { row, col } of positions) {
      const ref = a1Of(row, col);
      const range = sheet.getRange(row, col);
      const prior = sheetCellAt(state, sheetId, ref) as SpreadsheetCell | undefined;
      const cell = fromUniverCellData(range.getCellData() ?? null, prior, savedNumberFormat(range.getCellStyleData()?.n?.pattern));
      if (!cell.raw && !cell.format) { if (prior) cells[ref] = null; continue; }
      const style = styleOf(range.getCellStyleData());
      if (prior && prior.raw === cell.raw && (prior.format ?? null) === cell.format && JSON.stringify(prior.style ?? {}) === JSON.stringify(style)) continue;
      cells[ref] = { ...cell, ...(Object.keys(style).length || prior?.style ? { style } : {}) };
    }
    if (Object.keys(cells).length) push(sheetCellOps(state, sheetId, cells).ops);
  };
  /** Every cell of a sheet where Univer and the live Sheet differ (after a move Univer does not describe per cell). */
  const differingCells = (sheetId: string, saved: IWorkbookData) => {
    const shown = new Map<string, ICellData>();
    for (const [row, columns] of Object.entries((saved.sheets[sheetId]?.cellData ?? {}) as Record<string, Record<string, ICellData | null>>)) {
      for (const [col, cell] of Object.entries(columns ?? {})) if (cell) shown.set(a1Of(Number(row), Number(col)), cell);
    }
    const liveCells = sheetCells(state, sheetId);
    return [...new Set([...liveCells.keys(), ...shown.keys()])].filter(ref => {
      const value = liveCells.get(ref);
      return univerRaw(value ? liveCellData(value) : null) !== univerRaw(shown.get(ref));
    });
  };
  /** Sheets added, renamed, removed or reordered in the live document, mirrored into Univer (before rows and cells). */
  const syncSheets = (next: SheetState) => {
    const liveIds = next.flat.lists.get("sheets") ?? [];
    for (const sheet of book.getSheets()) {
      if (liveIds.includes(sheet.getSheetId()) || book.getSheets().length <= 1) continue;
      mutate(MUTATION.removeSheet, { subUnitId: sheet.getSheetId(), subUnitName: sheet.getSheetName() });
    }
    liveIds.forEach((sheetId, index) => {
      const name = next.names.get(sheetId) ?? sheetId;
      const sheet = book.getSheetBySheetId(sheetId);
      if (!sheet) {
        const size = (field: string, fallback: number) => Number(next.flat.leaves.get(joinPath(joinPath("sheets", sheetId), field)) ?? fallback) || fallback;
        mutate(MUTATION.insertSheet, { index, sheet: mergeWorksheetSnapshotWithDefault({ id: sheetId, name, rowCount: size("rowCount", 100), columnCount: size("columnCount", 26) }) });
      } else if (sheet.getSheetName() !== name) mutate(MUTATION.renameSheet, { subUnitId: sheetId, name, oldName: sheet.getSheetName() });
    });
    // Same order as the live sheets list.
    const shown = book.getSheets().map(sheet => sheet.getSheetId());
    liveIds.filter(id => shown.includes(id)).forEach((sheetId, index) => {
      const from = shown.indexOf(sheetId);
      if (from === index) return;
      mutate(MUTATION.orderSheet, { subUnitId: sheetId, fromOrder: from, toOrder: index });
      shown.splice(from, 1);
      shown.splice(index, 0, sheetId);
    });
  };

  // The workbook was opened from a snapshot taken before this binding: show anything written to the live sheet since.
  applying = true;
  try {
    syncSheets(state);
    const saved = book.save();
    for (const sheetId of state.axes.keys()) {
      const sheet = book.getSheetBySheetId(sheetId);
      if (!sheet) continue;
      const liveCells = sheetCells(state, sheetId);
      for (const ref of differingCells(sheetId, saved)) { const at = parseA1(ref)!; writeCell(sheet, at.row, at.col, liveCells.get(ref) ?? null); }
    }
  } catch (cause) { onError(cause instanceof Error ? cause.message : "The sheet could not be shown."); }
  finally { applying = false; }

  const listener: IDisposable = book.onCommandExecuted((command: ICommandInfo) => {
    if (applying) return;
    if (command.id.startsWith("sheet.mutation.") && !HANDLED.has(command.id) && !QUIET.test(command.id)) onNotKept();
    const params = command.params as { subUnitId?: string; range?: IRange; cellValue?: Record<string, Record<string, unknown> | null>; sheet?: IWorksheetData; index?: number; name?: string } | undefined;
    if (command.id === MUTATION.insertSheet && params?.sheet) {
      // A person's new sheet: added after the sheet before it, then its cells (a copied sheet has some).
      const added = params.sheet;
      const order = book.getSheets().map(sheet => sheet.getSheetId());
      const previous = order[order.indexOf(added.id) - 1];
      push([{ op: "insert", path: "sheets", value: { id: added.id, name: added.name, cells: {}, names: {}, rowCount: added.rowCount, columnCount: added.columnCount }, after: previous && state.axes.has(previous) ? previous : null }]);
      pushCells(added.id, Object.entries(added.cellData ?? {}).flatMap(([row, columns]) => Object.keys(columns ?? {}).map(col => ({ row: Number(row), col: Number(col) }))));
      return;
    }
    const sheetId = params?.subUnitId;
    if (!sheetId || !state.axes.has(sheetId)) return;
    if (command.id === MUTATION.renameSheet && params.name) {
      push([{ op: "set", path: joinPath(joinPath("sheets", sheetId), "name"), value: params.name }]);
    } else if (command.id === MUTATION.orderSheet) {
      // A person's moved sheet: placed after the sheet now before it in Univer.
      const order = book.getSheets().map(sheet => sheet.getSheetId()).filter(id => state.axes.has(id));
      const previous = order[order.indexOf(sheetId) - 1];
      push([{ op: "move", path: joinPath("sheets", sheetId), after: previous ?? null }]);
    } else if (command.id === MUTATION.removeSheet) {
      const remaining = [...state.axes.keys()].filter(id => id !== sheetId);
      if (!remaining.length) return;
      const active = state.flat.leaves.get("activeSheetId");
      push([{ op: "delete", path: joinPath("sheets", sheetId) }, ...(active === sheetId ? [{ op: "set" as const, path: "activeSheetId", value: remaining[0] }] : [])]);
    } else if (command.id === MUTATION.values) {
      pushCells(sheetId, Object.entries(params.cellValue ?? {}).flatMap(([row, columns]) => Object.keys(columns ?? {}).map(col => ({ row: Number(row), col: Number(col) }))));
    } else if ((command.id === MUTATION.insertRow || command.id === MUTATION.removeRows || command.id === MUTATION.insertCol || command.id === MUTATION.removeCol) && params.range) {
      const rows = command.id === MUTATION.insertRow || command.id === MUTATION.removeRows;
      const at = rows ? params.range.startRow : params.range.startColumn;
      const count = (rows ? params.range.endRow - params.range.startRow : params.range.endColumn - params.range.startColumn) + 1;
      const change = command.id === MUTATION.insertRow || command.id === MUTATION.insertCol ? "insert" : "delete";
      try { push(sheetStructureOps(state, sheetId, rows ? "rows" : "cols", change, at, count, () => newLiveId(rows ? "r" : "c"))); }
      catch (cause) { onError(cause instanceof Error ? cause.message : "That row or column change could not be written to the live Sheet."); }
    } else if (command.id === MUTATION.moveRows || command.id === MUTATION.moveCols) {
      pushCells(sheetId, differingCells(sheetId, book.save()).map(ref => { const at = parseA1(ref)!; return { row: at.row, col: at.col }; }));
    }
  });

  const observer = (_events: Array<Y.YEvent<Y.AbstractType<unknown>>>, transaction: Y.Transaction) => {
    const next = readState(root);
    const leaves = cellLeaves(next.flat);
    if (transaction.origin !== origin) {
      const changed: { sheetId: string; ref: string }[] = [];
      applying = true;
      try {
        syncSheets(next);
        for (const [sheetId, after] of next.axes) {
          const before = state.axes.get(sheetId);
          const sheet = book.getSheetBySheetId(sheetId);
          if (!before || !sheet) continue;
          mirrorAxis(sheet, "rows", before.rows, after.rows);
          mirrorAxis(sheet, "cols", before.cols, after.cols);
        }
        const note = (path: string) => {
          const [, sheetId, , key] = splitPath(path), parsed = key ? parseCellKey(key) : null, axes = sheetId ? next.axes.get(sheetId) : undefined;
          if (!sheetId || !parsed || !axes) return;
          const row = axisIndexOf(axes.rows, parsed.rowId), col = axisIndexOf(axes.cols, parsed.colId);
          if (row >= 0 && col >= 0) changed.push({ sheetId, ref: a1Of(row, col) });
        };
        for (const [path, json] of leaves) if (known.get(path) !== json) { placeCell(next, path, next.flat.leaves.get(path)); note(path); }
        for (const path of known.keys()) if (!leaves.has(path)) { placeCell(next, path, null); note(path); }
      } catch (cause) { onError(cause instanceof Error ? cause.message : "A change could not be shown in the sheet."); }
      finally { applying = false; }
      if (changed.length) onOutside(changed);
    }
    state = next;
    known = leaves;
  };
  root.observeDeep(observer);
  return { dispose: () => { listener.dispose(); root.unobserveDeep(observer); } };
}
