// A board's numbers from the rows of a sheet: the same words give the same numbers, without any AI. Every number carries where it came from, and a part whose
// column is gone says so; nothing is ever filled with zero or with an old value.
import type { Cell, Table } from "./read";
import type { Figure, Part, Where } from "./spec";

export interface From {
  sheet: string; column: string; /** The sum in words. */ rule: string; /** Rows that went in. */ rows: number; /** Rows left out: no number in them. */ skipped: number;
  /** What else the person has to know to trust the number. */ notes: string[];
  /** Said at the number itself: much of what it is made of could not be read. */ warn?: string[];
  /** Lines counted in it that equal the lines above them. */ maybe?: { column: string; line: string; value: number; key: string }[];
}
export type Shown =
  | { type: "number"; value: number | null; from: From }
  | { type: "chart"; points: { label: string; value: number; also?: number }[]; from: From }
  | { type: "table"; columns: string[]; rows: (string | number | null)[][]; more: number; from: From }
  | { type: "note"; text: string }
  /** The column can be read two ways: nothing is shown until the person has said which. */
  | { type: "ask"; column: string; what: "number" | "date"; example: string }
  | { type: "broken"; why: string; /** A column that was looked for and is not there, with those that are. */ missing?: { column: string; headers: string[] } };

class Broken extends Error {
  constructor(message: string, readonly missing?: { column: string; headers: string[] }) { super(message); }
}

const key = (text: string): string => text.trim().replace(/\s+/g, " ").toLowerCase();
function sheetOf(tables: Table[], name: string | undefined, column: string): Table {
  if (name !== undefined) return tables.find((t) => key(t.name) === key(name)) ?? (() => { throw new Broken(`There is no sheet called ${name}.`); })();
  const table = tables.find((t) => t.headers.some((h) => key(h) === key(column))) ?? tables[0];
  if (!table) throw new Broken("The file has no sheet with a row of headings.");
  return table;
}
function columnOf(table: Table, column: string): number {
  const at = table.headers.findIndex((h) => key(h) === key(column));
  if (at < 0) throw new Broken(`No column called ${column}.`, { column, headers: table.headers });
  return at;
}
class Ask { constructor(readonly column: string, readonly what: "number" | "date", readonly example: string) {} }
/** Before a column is added up or ordered by: it has to read one way only. */
function sure(table: Table, at: number, what: "number" | "date"): number {
  const column = table.columns[at]!, doubt = column[what], name = table.headers[at]!;
  if (doubt?.problem === "ask") throw new Ask(name, what, doubt.example);
  if (doubt) throw new Broken(`The column ${name} writes its ${what}s in two ways. Make them one way in the file.`);
  if (what === "number" && column.currencies.length > 1) throw new Broken(`The column ${name} holds ${column.currencies.join(" and ")}. Different currencies are not added up.`);
  return at;
}
const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;
/** What goes with every number of this table. */
function notesOf(table: Table, at: number, rows: Cell[][], where?: Where[]): string[] {
  const notes: string[] = [];
  if (table.totals) notes.push(`${many(table.totals, "total line", "total lines")} left out`);
  if (table.hidden) notes.push(`${many(table.hidden, "hidden row is", "hidden rows are")} counted`);
  const names = [table.headers[at]!, ...(where ?? []).map((w) => w.column)];
  for (const title of table.twice) if (names.some((n) => key(n) === key(title))) notes.push(`Two columns are called ${title}: the first is used`);
  const bad = rows.filter((r) => r[at]!.bad).length;
  if (bad) notes.push(`${many(bad, "cell has", "cells have")} no value (an error, or a formula without its result)`);
  if (table.unchecked) notes.push(`${many(table.unchecked, "total line was", "total lines were")} told by the name alone: a line above could not be read`);
  for (const line of table.counted.slice(0, 3)) notes.push(`A line called ${line} is counted: it does not equal the lines above`);
  const signed = table.columns[at]!.signed ?? [];
  if (signed.includes("dr")) notes.push("Dr is counted as minus, Cr as plus");
  if (signed.includes("end")) notes.push("A number ending in - is counted as minus");
  return notes;
}
/** More than a tenth of the filled cells of a column that is used gave nothing: that stands at the number. */
function unread(table: Table, rows: Cell[][], uses: [at: number, need: "number" | "date"][]): { warn?: string[] } {
  const warn = uses.flatMap(([at, need]) => {
    let filled = 0, not = 0;
    for (const row of rows) {
      const cell = row[at]!;
      if (cell.value === null && !cell.bad) continue;
      filled++;
      if (cell.bad || (need === "number" ? typeof cell.value !== "number" : cell.date === undefined)) not++;
    }
    return not * 10 > filled ? [`${not} of ${filled} cells of ${table.headers[at]} could not be read`] : [];
  });
  return warn.length ? { warn: [...new Set(warn)] } : {};
}
/** The lines to ask about among those of the columns shown. */
function asks(table: Table, columns: string[]): { maybe?: From["maybe"] } {
  const maybe = table.maybe.flatMap((m) => {
    const column = columns.find((c) => m.columns.includes(c));
    return column === undefined ? [] : [{ column, line: m.line, value: m.value, key: m.key }];
  });
  return maybe.length ? { maybe } : {};
}
/** The columns a filter reads as numbers or dates. */
const filtered = (table: Table, where: Where[] | undefined): [number, "number" | "date"][] => (where ?? []).flatMap((w): [number, "number" | "date"][] =>
  w.test === "before today" || w.test === "from today" ? [[columnOf(table, w.column), "date"]] : w.test === "below" || w.test === "above" ? [[columnOf(table, w.column), "number"]] : []);

const DAY = 86_400_000;
/** Midnight of the person's own today, in the calendar the dates of the sheet are kept in. */
export const today = (now: number): number => { const d = new Date(now); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };

function passes(cell: Cell, w: Where, now: number): boolean {
  switch (w.test) {
    case "empty": return cell.value === null;
    case "filled": return cell.value !== null;
    case "before today": return cell.date !== undefined && cell.date < today(now);
    case "from today": return cell.date !== undefined && cell.date >= today(now);
    case "is": return cell.value !== null && key(String(cell.value)) === key(w.value!);
    case "is not": return cell.value === null || key(String(cell.value)) !== key(w.value!);
    case "below": case "above": {
      const limit = Number(w.value!.replaceAll(",", ""));
      return typeof cell.value === "number" && Number.isFinite(limit) && (w.test === "below" ? cell.value < limit : cell.value > limit);
    }
  }
}

function kept(table: Table, where: Where[] | undefined, now: number): Cell[][] {
  if (!where?.length) return table.rows;
  const tests = where.map((w) => [columnOf(table, w.column), w] as const);
  return table.rows.filter((row) => tests.every(([at, w]) => passes(row[at]!, w, now)));
}

const HOW = { sum: "Sum of", count: "Count of", average: "Average of", least: "Smallest", most: "Largest", latest: "Newest" } as const;
export function ruleOf(figure: { how: keyof typeof HOW; column: string; where?: Where[]; less?: string }): string {
  const only = figure.where?.map((w) => `${w.column} ${w.test}${w.value === undefined ? "" : ` ${w.value}`}`).join(" and ");
  return `${HOW[figure.how]} ${figure.column}${only ? ` where ${only}` : ""}${figure.less ? `, less the sum of ${figure.less}` : ""}`;
}

/** The number of these rows, and how many went in. Null: no row had one. */
function reckon(rows: Cell[][], at: number, how: Figure["how"], by: number): { value: number | null; rows: number; skipped: number } {
  if (how === "count") { const n = rows.filter((r) => r[at]!.value !== null || r[at]!.bad).length; return { value: n, rows: n, skipped: 0 }; }
  const found: { n: number; date: number; place: number }[] = [];
  let skipped = 0;
  rows.forEach((row, place) => {
    const cell = row[at]!;
    if (typeof cell.value === "number") found.push({ n: cell.value, date: by < 0 ? 0 : row[by]!.date ?? -Infinity, place });
    else if (cell.value !== null && !cell.bad) skipped++;
  });
  if (!found.length) return { value: null, rows: 0, skipped };
  const value = how === "sum" ? found.reduce((sum, f) => sum + f.n, 0)
    : how === "average" ? found.reduce((sum, f) => sum + f.n, 0) / found.length
    : how === "least" ? found.reduce((least, f) => Math.min(least, f.n), Infinity)
    : how === "most" ? found.reduce((most, f) => Math.max(most, f.n), -Infinity)
    : found.reduce((newest, f) => (f.date > newest.date || (f.date === newest.date && f.place > newest.place) ? f : newest)).n;
  // Sums of money are not to show 0.30000000000000004.
  return { value: Math.round(value * 1e6) / 1e6, rows: how === "latest" || how === "least" || how === "most" ? 1 : found.length, skipped };
}

const dayName = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

/** The figure's number: its own, less the other column's, the other way round where the board says so. */
function figured(table: Table, rows: Cell[][], figure: Figure, by: number): { value: number | null; rows: number; skipped: number } {
  const own = reckon(rows, columnOf(table, figure.column), figure.how, by);
  const other = figure.less === undefined ? null : reckon(rows, columnOf(table, figure.less), "sum", -1);
  let value = own.value;
  if (other && other.value !== null) value = Math.round(((value ?? 0) - other.value) * 1e6) / 1e6;
  if (value !== null && figure.minus) value = -value || 0;
  return { value, rows: Math.max(own.rows, other?.rows ?? 0), skipped: own.skipped + (other?.skipped ?? 0) };
}

export function show(part: Part, tables: Table[], now: number): Shown {
  try {
    if (part.type === "note") return { type: "note", text: part.text };
    if (part.type === "table") {
      const table = sheetOf(tables, part.sheet, part.columns[0]!), at = part.columns.map((c) => columnOf(table, c));
      for (const w of part.where ?? []) if (w.test === "before today" || w.test === "from today") sure(table, columnOf(table, w.column), "date");
      const rows = [...kept(table, part.where, now)];
      if (part.sort) {
        const by = columnOf(table, part.sort.column), sign = part.sort.down ? -1 : 1;
        if (rows.some((r) => r[by]!.date !== undefined)) sure(table, by, "date");
        const rank = (c: Cell) => c.date ?? c.value;
        rows.sort((a, b) => {
          const x = rank(a[by]!), y = rank(b[by]!);
          if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // empty cells last, either way
          return sign * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)));
        });
      }
      const limit = part.rows ?? 8;
      const uses = filtered(table, part.where);
      if (part.sort) { const by = columnOf(table, part.sort.column); if (table.rows.some((r) => r[by]!.date !== undefined)) uses.push([by, "date"]); }
      const only = part.where?.map((w) => `${w.column} ${w.test}${w.value === undefined ? "" : ` ${w.value}`}`).join(" and ");
      return {
        type: "table", columns: at.map((i) => table.headers[i]!), rows: rows.slice(0, limit).map((r) => at.map((i) => (r[i]!.date === undefined ? r[i]!.value : dayName.format(r[i]!.date)))), more: Math.max(0, rows.length - limit),
        from: { sheet: table.name, column: part.columns.join(", "), rule: only ? `Rows where ${only}` : "All rows", rows: rows.length, skipped: 0, notes: notesOf(table, at[0]!, rows, part.where), ...unread(table, table.rows, uses), ...asks(table, at.map((i) => table.headers[i]!)) },
      };
    }
    const figure = part.of, table = sheetOf(tables, figure.sheet, figure.column), at = columnOf(table, figure.column), by = figure.by === undefined ? -1 : columnOf(table, figure.by);
    if (figure.how !== "count") sure(table, at, "number");
    if (by >= 0) sure(table, by, "date");
    const less = figure.less === undefined ? -1 : sure(table, columnOf(table, figure.less), "number");
    const also = part.type === "chart" ? part.also : undefined;
    if (also) { sure(table, columnOf(table, also.column), "number"); for (const w of also.where ?? []) if (w.test === "below" || w.test === "above") sure(table, columnOf(table, w.column), "number"); }
    for (const w of figure.where ?? []) {
      if (w.test === "before today" || w.test === "from today") sure(table, columnOf(table, w.column), "date");
      if (w.test === "below" || w.test === "above") sure(table, columnOf(table, w.column), "number");
    }
    const rows = kept(table, figure.where, now);
    if (by >= 0 && rows.length && !rows.some((r) => r[by]!.date !== undefined)) throw new Broken(`The column ${table.headers[by]} has no dates, so the newest can not be told.`);
    const uses = filtered(table, figure.where);
    if (by >= 0) uses.push([by, "date"]);
    const trust = (more: [number, "number" | "date"][] = []) => ({
      ...unread(table, rows, [...(figure.how === "count" ? [] : [[at, "number"] as [number, "number"]]), ...(less < 0 ? [] : [[less, "number"] as [number, "number"]]), ...more]),
      ...asks(table, [table.headers[at]!]),
    });
    // What a filter cannot read never reaches the rows below, so it is looked at over the whole table.
    const hiddenByFilter = unread(table, table.rows, uses).warn ?? [];
    const trusted = (more?: [number, "number" | "date"][]) => { const t = trust(more), warn = [...(t.warn ?? []), ...hiddenByFilter]; return { ...t, ...(warn.length ? { warn: [...new Set(warn)] } : {}) }; };
    if (part.type === "number") {
      const { value, rows: used, skipped } = figured(table, rows, figure, by);
      return { type: "number", value, from: { sheet: table.name, column: table.headers[at]!, rule: ruleOf(figure), rows: used, skipped, notes: notesOf(table, at, rows, figure.where), ...trusted() } };
    }
    const along = columnOf(table, part.along.column);
    if (part.along.step === "month") sure(table, along, "date");
    type Group = { at: number; rows: Cell[][] };
    const grouped = (all: Cell[][]) => {
      const groups = new Map<string, Group>();
      let undated = 0;
      for (const row of all) {
        const cell = row[along]!;
        if (part.along.step === "month") {
          if (cell.date === undefined) { undated++; continue; }
          const d = new Date(cell.date), month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
          const label = monthName.format(month);
          (groups.get(label) ?? groups.set(label, { at: month, rows: [] }).get(label)!).rows.push(row);
        } else {
          if (cell.value === null) { undated++; continue; }
          const label = String(cell.value);
          (groups.get(label) ?? groups.set(label, { at: groups.size, rows: [] }).get(label)!).rows.push(row);
        }
      }
      return { groups, undated };
    };
    const first = grouped(rows), second = also ? grouped(kept(table, also.where, now)) : null;
    let used = 0, skipped = first.undated;
    const labels = new Map([...first.groups, ...(second?.groups ?? [])].map(([label, g]) => [label, g.at]));
    let points = [...labels].sort((a, b) => a[1] - b[1]).map(([label, month]) => {
      const one = figured(table, first.groups.get(label)?.rows ?? [], figure, by);
      const two = also ? figured(table, second!.groups.get(label)?.rows ?? [], also, -1) : null;
      used += one.rows; skipped += one.skipped;
      if (one.value === null && (two?.value ?? null) === null) return null;
      return { label, value: one.value ?? 0, ...(two ? { also: two.value ?? 0 } : {}), month };
    }).filter((p): p is { label: string; value: number; also?: number; month: number } => p !== null);
    // Months go by time, the newest kept; names go by size, the largest kept.
    points = part.along.step === "month" ? points.slice(-(part.last ?? 12)) : points.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, part.last ?? 12);
    return { type: "chart", points: points.map(({ month: _, ...point }) => point), from: { sheet: table.name, column: table.headers[at]!, rule: `${ruleOf(figure)}${also ? ` and ${ruleOf(also)}` : ""}, by ${part.along.step === "month" ? `month of ${part.along.column}` : part.along.column}`, rows: used, skipped, notes: notesOf(table, at, rows, figure.where), ...trusted(part.along.step === "month" ? [[along, "date"]] : []) } };
  } catch (error) {
    if (error instanceof Ask) return { type: "ask", column: error.column, what: error.what, example: error.example };
    if (error instanceof Broken) return { type: "broken", why: error.message, missing: error.missing };
    throw error;
  }
}

/** How a number is written: the person's currency in lakhs and crores for rupees, in thousands elsewhere. */
export function written(value: number | null, unit: "money" | "plain" | "percent" | undefined, currency = "₹"): string {
  if (value === null) return "No number";
  const text = new Intl.NumberFormat(currency === "₹" ? "en-IN" : "en-US", { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 }).format(Math.abs(value));
  const sign = value < 0 ? "−" : "";
  return unit === "money" ? `${sign}${currency}${text}` : unit === "percent" ? `${sign}${text}%` : `${sign}${text}`;
}
export const age = (read: number, now: number): string => {
  const minutes = Math.floor((now - read) / 60_000);
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : now - read < DAY ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor((now - read) / DAY)} days ago`;
};
