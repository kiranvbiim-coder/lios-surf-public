// The months of a board with dates: one is chosen and its rows are what the numbers are made of. Two months are compared only when the sheet holds both of them
// from the first day to the last; a wrong comparison is worse than none.
import { show, today } from "./compute";
import type { Table } from "./read";
import type { Board, Part } from "./spec";

const start = (ms: number, add = 0): number => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1); };
const DAY = 86_400_000;
const long = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }), short = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export interface Dated { column: string; sheet?: string }
/** The column that says when: that of the month chart, else the one the newest balance goes by. */
export function datedBy(board: Board): Dated | null {
  for (const p of board.parts) if (p.type === "chart" && p.along.step === "month") return { column: p.along.column, sheet: p.of.sheet };
  for (const p of board.parts) if ((p.type === "number" || p.type === "chart") && p.of.by) return { column: p.of.by, sheet: p.of.sheet };
  return null;
}
const tableOf = (tables: Table[], dated: Dated): { table: Table; at: number } | null => {
  const table = tables.find((t) => (dated.sheet === undefined ? t.headers.includes(dated.column) : t.name === dated.sheet)), at = table?.headers.indexOf(dated.column) ?? -1;
  return table && at >= 0 && !table.columns[at]!.date ? { table, at } : null;
};
const dates = (table: Table, at: number): number[] => table.rows.flatMap((r) => (r[at]!.date === undefined ? [] : [r[at]!.date!]));

/** The last four months that have rows, oldest first. None: no month to choose. */
export function months(tables: Table[], dated: Dated | null): { at: number; label: string; name: string }[] {
  const found = dated && tableOf(tables, dated);
  if (!found) return [];
  const all = [...new Set(dates(found.table, found.at).map((d) => start(d)))].sort((a, b) => a - b);
  return all.length < 2 ? [] : all.slice(-4).map((at) => ({ at, label: short.format(at), name: long.format(at) }));
}

/** Only the rows of that month, in the sheet that has the dates. */
export function inMonth(tables: Table[], dated: Dated, month: number): Table[] {
  const found = tableOf(tables, dated);
  if (!found) return tables;
  return tables.map((t) => (t !== found.table ? t : { ...t, rows: t.rows.filter((r) => r[found.at]!.date !== undefined && start(r[found.at]!.date!) === month), totals: 0, maybe: [], counted: [] }));
}
/** A part of the board for one month: the chart over the months stays whole. */
export const partTables = (part: Part, tables: Table[], dated: Dated | null, month: number | null): Table[] =>
  month === null || !dated || (part.type === "chart" && part.along.step === "month") ? tables : inMonth(tables, dated, month);

/** The sheet holds the month from its first day (a row on it, or one before) to its last (a row on it, or one after), and the month is over. */
export function whole(all: number[], month: number, now: number): boolean {
  const next = start(month, 1);
  return next <= today(now) && all.some((d) => d < month + DAY) && all.some((d) => d >= next - DAY);
}

/** Why the chosen month is not compared; null when it is. */
export function notCompared(tables: Table[], dated: Dated, month: number, now: number): string | null {
  const found = tableOf(tables, dated);
  if (!found) return null;
  const all = dates(found.table, found.at), name = long.format(month), before = long.format(start(month, -1));
  if (start(month, 1) > today(now)) return `${name} is not over, so it is not compared.`;
  if (!whole(all, month, now)) return `The sheet may not hold all of ${name}, so it is not compared.`;
  if (!whole(all, start(month, -1), now)) return `The sheet may not hold all of ${before}, so ${name} is not compared.`;
  return null;
}

/** "+15% compared with November", for a plain sum, count or average of two whole months; null in every doubt. */
export function change(part: Part, tables: Table[], dated: Dated, month: number, now: number): string | null {
  if (part.type !== "number" || !["sum", "count", "average"].includes(part.of.how) || notCompared(tables, dated, month, now)) return null;
  const found = tableOf(tables, dated)!;
  // A row without a date belongs to no month.
  const column = found.table.headers.indexOf(part.of.column);
  if (column < 0 || found.table.rows.some((r) => r[column]!.value !== null && r[found.at]!.date === undefined)) return null;
  const before = start(month, -1), a = show(part, inMonth(tables, dated, month), now), b = show(part, inMonth(tables, dated, before), now);
  if (a.type !== "number" || b.type !== "number" || a.value === null || b.value === null || b.value <= 0 || a.value < 0 || a.from.warn || b.from.warn) return null;
  const percent = Math.round((a.value / b.value - 1) * 100);
  return `${percent > 0 ? "+" : percent < 0 ? "−" : ""}${Math.abs(percent)}% compared with ${long.format(before)}`;
}
