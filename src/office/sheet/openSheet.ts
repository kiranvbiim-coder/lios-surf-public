import * as Y from "yjs";
import { flattenLive, fromLiveRoot, LIVE_ROOT, liveListBase, newLiveId, applyLiveOpsToDoc, seedLiveRoot, type LiveOpInput } from "./liveDoc";
import { a1Of, axisIdAt, columnIndex, mapAxisIndex, parseA1 } from "./liveSheet";
import { sheetCellAt, sheetCellOps, sheetCells, sheetState, sheetStructureOps, type SheetState } from "./liveSheetOps";
import type { Actor, Done } from "../../screens/contract";
import { type Change, record } from "../history";
import type { Picked } from "../host";
import type { SpreadsheetContent } from "./model";
import { COLUMNS, type From, isNumber, isPercent, isSourcesHead, KEYS, mayStand, plainWords, readFrom, SOURCES, standing, unitOf, writtenKind } from "./sources";

/**
 * One open sheet and the two who write in it. The person writes through the grid (binding.ts), the AI through `actions` below; both write the same Yjs document,
 * cell by cell. The AI says what it wants by the addresses it *read*: rows the person inserted since are followed, and a cell the person changed since is not
 * overwritten; the AI is told and can read again.
 */
import { verdict, verdictWords } from "../../finance/verdict";
import type { Finished } from "../../finance/finished";
export interface OpenSheet {
  doc: Y.Doc;
  /** The file it came from, as the host knows it; null for a new sheet. */
  file: Picked | null;
  /** The file's bytes and what was read from them, so that saving rewrites only what changed. */
  original: Uint8Array | null; base: SpreadsheetContent | null;
  /** The person changed something the live sheet does not carry (widths, borders, merged cells). */
  notKept: boolean;
  /** Where rows and columns stood at the AI's last read: it names cells by those addresses. */
  seen: SheetState | null;
  /** What the AI knows of each cell (by row and column id): what it was *shown*, or wrote itself. A filled cell it does not know like this is not its to change. */
  known: Map<string, string>;
  /** What the AI changed here, for the person to see and take back. */
  history: Change[];
  /** What the AI filled into a valuation sheet since the last start: taken back together, as one. */
  run: Run | null;
  /** True while the person is typing in a cell; set by the screen. */
  typing: () => { sheetId: string; ref: string } | null;
  /** Puts a cell still being typed in into the sheet; set by the screen. */
  finish: () => Promise<unknown>;
  /** What a cell displays in the open grid, formulas worked out; set by the screen. */
  shows?: (tab: string, cell: string) => string;
}

export function openSheet(content: SpreadsheetContent, file: OpenSheet["file"], original: Uint8Array | null): OpenSheet {
  const doc = new Y.Doc(), root = doc.getMap<unknown>(LIVE_ROOT);
  doc.transact(() => seedLiveRoot(root, "spreadsheet", content as unknown as Record<string, unknown>));
  return { doc, file, original, base: original ? content : null, notKept: false, seen: null, known: new Map(), history: [], run: null, typing: () => null, finish: async () => {} };
}

const state = (sheet: OpenSheet): SheetState => {
  const root = sheet.doc.getMap<unknown>(LIVE_ROOT);
  return sheetState(flattenLive(root), (path) => liveListBase(root, path));
};
/** The sheet as it would be saved now. */
export const contentOf = (sheet: OpenSheet): SpreadsheetContent => fromLiveRoot(sheet.doc.getMap<unknown>(LIVE_ROOT)) as unknown as SpreadsheetContent;
/** Rows or columns were inserted, deleted or moved: formatting that stays with a position in the file no longer lines up. */
export const shapeChanged = (sheet: OpenSheet): boolean => [...state(sheet).axes.values()].some((a) => [...a.rows.ids, ...a.cols.ids].some((id) => !/^n\d+$/.test(id)));

const MOST_READ = 600;
/** What is in the sheet now, short, for the AI. Only what is shown here counts as read. */
export function readForAi(sheet: OpenSheet): string {
  const now = (sheet.seen = state(sheet));
  sheet.known.clear();
  const lines: string[] = [];
  let left = MOST_READ;
  for (const [id, name] of now.names) {
    const cells = filled(now, id);
    lines.push(`Sheet "${name}": ${cells.length === 0 ? "empty" : `${cells.length} filled cells`}`);
    for (const [ref, raw] of cells.slice(0, left)) lines.push(show(sheet, now, id, ref, raw));
    if (cells.length > left) lines.push(`(${cells.length - left} more cells not shown: read_cells shows them)`);
    left = Math.max(0, left - cells.length);
  }
  // A valuation sheet says which of the add-on's figures each of its cells takes; the gate reads this line (R1).
  if (sourcesTab(now)) lines.push(`Valuation cells (DCF tab) and the valuation_inputs keys each takes: ${JSON.stringify(KEYS)}. B60 is long_term_debt plus short_term_debt: write it worked_out. With a lease row (row 29), B61 stays 0.`);
  const check = checkOf(sheet);
  if (check) lines.push(`The program's check of this valuation (not yours): ${verdictWords(check)}${check.missing.length ? " While it says not finished, do not call the valuation finished: say what it lists." : ""}`);
  return lines.join("\n");
}

/** The program's word on the open workbook; null where it is no valuation of ours or the grid does not stand yet. */
export const checkOf = (sheet: OpenSheet): Finished | null => (sheet.shows ? verdict(contentOf(sheet), sheet.shows) : null);

const filled = (now: SheetState, id: string): [string, string][] => [...sheetCells(now, id)].map(([ref, cell]): [string, string] => [ref, String(cell.raw ?? "")]).filter(([, raw]) => raw !== "")
  .sort(([a], [b]) => { const x = parseA1(a)!, y = parseA1(b)!; return x.row - y.row || x.col - y.col; });
function show(sheet: OpenSheet, now: SheetState, id: string, ref: string, raw: string): string {
  const { row, col } = parseA1(ref)!;
  sheet.known.set(cellId(now, id, row, col), raw);
  return `${ref}: ${raw}`;
}

/** A part of one sheet, such as "A601:C900", for what the short reading left out. */
export function readRange(sheet: OpenSheet, inputs: { sheet?: string; range: string }): string {
  const now = state(sheet), id = sheetId(now, inputs.sheet);
  const [from, to = from] = inputs.range.toUpperCase().split(":").map((end) => parseA1(end));
  if (!from || !to) throw new Error('Say the part as two corners, such as "A1:D50".');
  const inside = filled(now, id).filter(([ref]) => { const { row, col } = parseA1(ref)!; return row >= Math.min(from.row, to.row) && row <= Math.max(from.row, to.row) && col >= Math.min(from.col, to.col) && col <= Math.max(from.col, to.col); });
  if (inside.length > MOST_READ) throw new Error(`That part holds ${inside.length} cells. Read at most ${MOST_READ} at a time.`);
  sheet.seen = now;
  return inside.length ? inside.map(([ref, raw]) => show(sheet, now, id, ref, raw)).join("\n") : "Nothing is written there.";
}

const cellId = (now: SheetState, id: string, row: number, col: number): string => `${id}/${axisIdAt(now.axes.get(id)!.rows, row)}.${axisIdAt(now.axes.get(id)!.cols, col)}`;
const sheetId = (now: SheetState, name: unknown): string => {
  const id = name === undefined || name === "" ? String(now.flat.leaves.get("activeSheetId") ?? [...now.names.keys()][0]) : now.byName.get(String(name).toLowerCase());
  if (!id || !now.axes.has(id)) throw new Error(`There is no sheet "${String(name)}". Sheets: ${[...now.names.values()].join(", ")}.`);
  return id;
};
/** Applies the ops as one change and answers how to take exactly that change back: a cell somebody wrote after it stays as they left it. */
function write(sheet: OpenSheet, ops: LiveOpInput[]): Y.UndoManager | null {
  if (!ops.length) return null;
  const origin = { source: "lios-sheet-action" }, undo = new Y.UndoManager(sheet.doc.getMap<unknown>(LIVE_ROOT), { trackedOrigins: new Set([origin]), captureTimeout: 0 });
  applyLiveOpsToDoc(sheet.doc, "spreadsheet", ops, origin);
  return undo;
}

/** One filled cell, by row and column id so that inserted rows are followed: what stood there before the run and what the run left. */
interface Filled { sheet: string; row: string; col: string; before: Record<string, unknown> | null; after: string }
interface Run { cells: Map<string, Filled>; change: Change | null }

const rawAt = (now: SheetState, id: string, ref: string): string => String(sheetCellAt(now, id, ref)?.raw ?? "");
const A = (col: number, row: number) => a1Of(row, col);

/** The tab LiOS keeps the sources in, if this is a valuation sheet. */
function sourcesTab(now: SheetState): string | null {
  const id = now.byName.get(SOURCES.toLowerCase());
  return id && isSourcesHead(COLUMNS.map((_c, i) => rawAt(now, id, A(i, 0)))) ? id : null;
}

/** The Sources tab's row for a cell, or the first empty one. */
function sourceRow(now: SheetState, id: string, ref: string, taken: Set<number>): number {
  for (let row = 1; ; row++) {
    const said = rawAt(now, id, A(0, row));
    if (said === ref || (said === "" && !taken.has(row))) { taken.add(row); return row; }
  }
}

/** Takes back what the run filled: every cell that still holds what the run left there. What somebody wrote since stays. */
function takeRunBack(sheet: OpenSheet, run: Run): string | null {
  const now = state(sheet), wanted = new Map<string, Record<string, Record<string, unknown> | null>>();
  for (const cell of run.cells.values()) {
    const axes = now.axes.get(cell.sheet);
    const row = axes?.rows.ids.indexOf(cell.row) ?? -1, col = axes?.cols.ids.indexOf(cell.col) ?? -1;
    if (row < 0 || col < 0) continue;
    const ref = a1Of(row, col);
    if (rawAt(now, cell.sheet, ref) !== cell.after) continue;
    if (!wanted.has(cell.sheet)) wanted.set(cell.sheet, {});
    wanted.get(cell.sheet)![ref] = cell.before;
  }
  if (!wanted.size) return "Everything the AI filled has been changed since; nothing was taken back.";
  write(sheet, [...wanted].flatMap(([id, cells]) => sheetCellOps(now, id, cells).ops));
  if (sheet.run === run) sheet.run = null;
  return null;
}

/**
 * The AI writing into a valuation sheet (one with a "Sources" tab). Every number brings where it comes from, or nothing at all is written; it goes into an
 * empty cell or one the AI itself filled, never over a filed figure or the person's own, beside which its number stands in "Sources" as a proposal.
 */
function fill(sheet: OpenSheet, inputs: { sheet?: string; cells: Record<string, string | number | boolean | null>; from?: Record<string, unknown> }): Done {
  // A valuation sheet opens on its summary; a write that names no tab is meant for the calculation, which is also how the gate reads it.
  const now = state(sheet), id = sheetId(now, inputs.sheet || (now.byName.has("dcf") ? "DCF" : undefined)), sources = sourcesTab(now)!;
  if (id === sources) throw new Error(`The "${SOURCES}" tab is written by LiOS from each number's \`from\`, not by hand.`);
  const read = sheet.seen?.axes.has(id) ? sheet.seen : now, typing = sheet.typing();
  const tab = now.names.get(id)!, currency = rawAt(now, id, "B3");
  const sourced = new Map(Object.entries(inputs.from ?? {}).map(([k, v]) => [k.toUpperCase(), v]));
  const rows: Record<string, Record<string, unknown> | null> = {}, wanted: typeof rows = {}, taken = new Set<number>([0]);
  const written: string[] = [], proposed: string[] = [], left: string[] = [], refused: string[] = [];
  for (const [address, value] of Object.entries(inputs.cells)) {
    const ref = address.toUpperCase(), at = parseA1(ref);
    if (!at) throw new Error(`"${address}" is not a cell address such as B5.`);
    const then = read.axes.get(id)!, is = now.axes.get(id)!;
    const row = mapAxisIndex(then.rows, is.rows, at.row), col = mapAxisIndex(then.cols, is.cols, at.col);
    if (row === null || col === null) { left.push(`${ref} (its row or column was deleted)`); continue; }
    const to = a1Of(row, col), raw = value === null ? "" : String(value), held = rawAt(now, id, to);
    if (typing && typing.sheetId === id && typing.ref === to) { left.push(`${ref} (the person is typing in it)`); continue; }
    // A sheet with a lease row takes the payments off the cash flow: a lease debt beside that would count them twice.
    if (tab === "DCF" && to === "B61" && raw !== "" && Number(raw) !== 0 && rawAt(now, id, "A29").startsWith("Lease payments")) { refused.push(`${ref}: the lease payments already come off the cash flow (row 29), so this cell stays 0`); continue; }
    let from: From | null = null;
    const unit = tab === "DCF" ? unitOf(to, currency) : null, why = mayStand(raw, unit !== null);
    if (why) { refused.push(`${ref}: ${why}`); continue; }
    if (raw !== "" && (isNumber(raw) || sourced.has(ref))) {
      const got = readFrom(sourced.get(ref), raw, unit, isPercent(to));
      if (typeof got === "string") { refused.push(`${ref}: ${got}`); continue; }
      from = got;
    }
    const key = tab === "DCF" ? to : `${tab}!${to}`;
    const line = sourceRow(now, sources, key, taken);
    const mine = rawAt(now, sources, A(0, line)) === key && plainWords(held) === plainWords(rawAt(now, sources, A(9, line)));
    const theirs = held !== "" && !mine;
    if (theirs && held === raw) continue;
    if (from) {
      // A proposal keeps what stood there of the run's own, if anything did.
      const kept = theirs ? rawAt(now, sources, A(9, line)) : plainWords(raw);
      const said = [key, writtenKind(from.kind), from.name, from.address, from.as_of, from.unit, from.quote, from.reason, from.other, kept, theirs ? plainWords(raw) : "", standing(tab, to, theirs ? "" : raw)];
      said.forEach((text, c) => { rows[A(c, line)] = text === "" ? null : { raw: text, format: null }; });
    }
    if (theirs) { (from ? proposed : left).push(from ? ref : `${ref} (it holds the person's or a filed figure)`); continue; }
    wanted[to] = raw === "" ? null : { ...sheetCellAt(now, id, to), raw };
    written.push(to);
  }
  if (refused.length) throw new Error(`Nothing was written. ${refused.join("; ")}.`);

  const run = sheet.run?.change?.back ? sheet.run : { cells: new Map(), change: null } as Run;
  const note = (tabId: string, cells: typeof rows) => {
    for (const [ref, cell] of Object.entries(cells)) {
      const { row, col } = parseA1(ref)!, key = cellId(now, tabId, row, col), axes = now.axes.get(tabId)!;
      const after = String(cell?.raw ?? ""), was = run.cells.get(key);
      if (was) was.after = after;
      else run.cells.set(key, { sheet: tabId, row: axisIdAt(axes.rows, row), col: axisIdAt(axes.cols, col), before: sheetCellAt(now, tabId, ref) ?? null, after });
    }
  };
  note(id, wanted); note(sources, rows);
  write(sheet, [...sheetCellOps(now, id, wanted, read.axes).ops, ...sheetCellOps(now, sources, rows).ops]);
  const after = state(sheet);
  for (const to of written) { const { row, col } = parseA1(to)!; sheet.known.set(cellId(after, id, row, col), rawAt(after, id, to)); }
  const back = async () => takeRunBack(sheet, run);
  if (written.length || proposed.length) {
    const what = `The AI filled ${[...run.cells.values()].filter((c) => c.sheet === id).length} cells, each with its source`;
    if (run.change) run.change.what = what;
    else { record(sheet.history, what, back); run.change = sheet.history[sheet.history.length - 1]!; sheet.run = run; }
  }
  const said = [written.length ? `Written: ${written.join(", ")}.` : "Nothing was written.",
    proposed.length ? `Not overwritten, your number is in "${SOURCES}" as a proposal: ${proposed.join(", ")}.` : "",
    left.length ? `Left alone: ${left.join("; ")}.` : ""].filter(Boolean).join(" ");
  return { said, ...(written.length || proposed.length ? { undo: back } : {}) };
}

/** Writes cells (null or "" empties one). Says which were written and which were left because the person is working there. */
export function setCells(sheet: OpenSheet, inputs: { sheet?: string; cells: Record<string, string | number | boolean | null>; from?: Record<string, unknown> }, by: Actor): Done {
  if (by === "ai" && sourcesTab(state(sheet))) return fill(sheet, inputs);
  const now = state(sheet), id = sheetId(now, inputs.sheet), read = sheet.seen?.axes.has(id) ? sheet.seen : now;
  const typing = sheet.typing();
  const wanted: Record<string, Record<string, unknown> | null> = {}, left: string[] = [], written: string[] = [];
  const changed: string[] = [];
  for (const [address, value] of Object.entries(inputs.cells)) {
    const ref = address.toUpperCase(), at = parseA1(ref);
    if (!at) throw new Error(`"${address}" is not a cell address such as B5.`);
    const then = read.axes.get(id)!, is = now.axes.get(id)!;
    const row = mapAxisIndex(then.rows, is.rows, at.row), col = mapAxisIndex(then.cols, is.cols, at.col);
    if (row === null || col === null) { left.push(`${ref} (its row or column was deleted)`); continue; }
    const to = a1Of(row, col), present = sheetCellAt(now, id, to);
    if (typing && typing.sheetId === id && typing.ref === to) { left.push(`${ref} (the person is typing in it)`); continue; }
    // A filled cell must be as the AI last saw or wrote it; an empty one it knew as filled was emptied by the person.
    const raw = String(present?.raw ?? ""), knew = sheet.known.get(cellId(now, id, row, col));
    if (by === "ai" && (knew ?? "") !== raw) { left.push(knew === undefined ? `${ref} (it holds something you have not read)` : `${ref} (changed since you read it; it is now ${JSON.stringify(raw)} at ${to})`); continue; }
    wanted[ref] = value === null || value === "" ? null : { ...present, raw: String(value) };
    if (raw !== String(value ?? "")) changed.push(`${to}: ${raw === "" ? "empty" : raw} → ${value === null || value === "" ? "empty" : String(value)}`);
    written.push(to);
  }
  const undo = write(sheet, sheetCellOps(now, id, wanted, read.axes).ops);
  // What the AI wrote it knows; what the person changed meanwhile stays unread.
  if (by === "ai") {
    const after = state(sheet);
    for (const to of written) { const { row, col } = parseA1(to)!; sheet.known.set(cellId(after, id, row, col), String(sheetCellAt(after, id, to)?.raw ?? "")); }
  }
  const said = [written.length ? `Written: ${written.join(", ")}.` : "Nothing was written.", left.length ? `Left alone: ${left.join("; ")}. Read the sheet again before writing there.` : ""].filter(Boolean).join(" ");
  const back = async () => (undo?.undo() ? null : "Somebody has changed these cells since; nothing was taken back.");
  if (by === "ai" && undo && changed.length) record(sheet.history, changed.length > 6 ? `${changed.slice(0, 6).join(", ")} and ${changed.length - 6} more` : changed.join(", "), back);
  return { said, ...(undo ? { undo: back } : {}) };
}

/** Rows or columns may only be deleted when the AI has read everything in them: what the person wrote there since would be gone with them. */
function unchangedSinceRead(sheet: OpenSheet, now: SheetState, id: string, axis: "rows" | "cols", at: number, count: number): void {
  for (const [ref, raw] of filled(now, id)) {
    const { row, col } = parseA1(ref)!, index = axis === "rows" ? row : col;
    if (index >= at && index < at + count && sheet.known.get(cellId(now, id, row, col)) !== raw) throw new Error(`Nothing was deleted: ${ref} holds something you have not read as it is now. Read it first.`);
  }
}

/** Inserts or deletes whole rows or columns. `at` is a row number (1, 2, …) or a column letter. */
export function changeShape(sheet: OpenSheet, inputs: { sheet?: string; change: "insert" | "delete"; axis: "rows" | "cols"; at: string | number; count?: number }, by: Actor = "ai"): Done {
  if (sheet.typing()) throw new Error("The person is typing in a cell. Try again in a moment.");
  const now = state(sheet), id = sheetId(now, inputs.sheet);
  const said = inputs.axis === "rows" ? Number(inputs.at) - 1 : columnIndex(String(inputs.at).toUpperCase()), count = inputs.count ?? 1;
  if (!Number.isInteger(said) || said < 0 || !Number.isInteger(count) || count < 1 || count > 1000) throw new Error("Say where as a row number or a column letter, and how many as a number from 1 to 1000.");
  // The AI says where by what it read; rows or columns inserted since are followed.
  const read = sheet.seen?.axes.has(id) ? sheet.seen : null;
  const at = read ? mapAxisIndex(read.axes.get(id)![inputs.axis], now.axes.get(id)![inputs.axis], said) : said;
  if (at === null) throw new Error("That row or column has been deleted since you read the sheet. Read it again.");
  if (id === sourcesTab(now)) throw new Error(`The "${SOURCES}" tab keeps where the numbers come from; its rows and columns stay.`);
  if (inputs.change === "delete") unchangedSinceRead(sheet, now, id, inputs.axis, at, count);
  const made = new Set<string>();
  const undo = write(sheet, sheetStructureOps(now, id, inputs.axis, inputs.change, at, count, () => { const next = newLiveId(inputs.axis === "rows" ? "r" : "c"); made.add(next); return next; }));
  // From here on the AI's addresses are those after its own change.
  if (by === "ai" && sheet.seen) sheet.seen = state(sheet);
  const takeBack = async () => {
    // Taking new rows away again would also take away what was written in them since.
    const used = [...state(sheet).flat.leaves.keys()].some((path) => path.includes("/cells/") && path.split("/").at(-1)!.split(".").some((part) => made.has(part)));
    if (used) return "Something is written in the new rows or columns; they were left.";
    return undo?.undo() ? null : "This has been changed since; nothing was taken back.";
  };
  if (by === "ai" && undo) record(sheet.history, `${inputs.change === "insert" ? "Inserted" : "Deleted"} ${count} ${inputs.axis === "rows" ? "row" : "column"}${count === 1 ? "" : "s"} at ${String(inputs.at).toUpperCase()}`, takeBack);
  return { said: "Done. Addresses have moved; read the sheet again.", ...(undo ? { undo: takeBack } : {}) };
}
