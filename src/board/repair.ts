// A board repairs itself only where there is no doubt: a column or sheet that is gone has exactly one heir. A wrong number is worse than none, so anything
// else is left to the person. What was changed is told.
import type { Table } from "./read";
import type { Board, Part } from "./spec";

const plain = (name: string) => name.trim().toLowerCase();
/** The heading without how it is written: case, punctuation and the currency. "Amount (INR)" and "amount_₹" are "amount"; "Amount (due)" is not. */
const core = (name: string) => name.toLowerCase().replaceAll("_", " ").replace(/₹|\$|€|£|\b(?:rs|inr|usd|eur|gbp|rupees)\b/g, "").replace(/[^\p{L}\p{N}]/gu, "");

const currency = (heading: string): string | null => { const name = heading.replaceAll("_", " "); return (/₹|\b(?:rs|inr|rupees)\b/i.test(name) ? "₹" : /\$|\busd\b/i.test(name) ? "$" : /€|\beur\b/i.test(name) ? "€" : /£|\bgbp\b/i.test(name) ? "£" : null); };
/** A heading in another currency than the old one, or than the board writes, is not the same column. */
const otherMoney = (from: string, to: string, board: string): boolean => { const next = currency(to); return next !== null && (next !== board || (currency(from) ?? next) !== next); };

const columnsOf = (part: Part): string[] => {
  if (part.type === "note") return [];
  if (part.type === "table") return [...part.columns, ...(part.where ?? []).map((w) => w.column), ...(part.sort ? [part.sort.column] : [])];
  const figures = [part.of, ...(part.type === "chart" && part.also ? [part.also] : [])];
  return [...figures.flatMap((f) => [f.column, ...(f.where ?? []).map((w) => w.column), ...(f.by ? [f.by] : []), ...(f.less ? [f.less] : [])]), ...(part.type === "chart" ? [part.along.column] : [])];
};
const sheetOf = (part: Part): string | undefined => (part.type === "table" ? part.sheet : part.type === "note" ? undefined : part.of.sheet);
const inSheet = (part: Part, sheet: string): Part => (part.type === "table" ? { ...part, sheet } : part.type === "note" ? part : part.type === "chart" && part.also ? { ...part, of: { ...part.of, sheet }, also: { ...part.also, sheet } } : { ...part, of: { ...part.of, sheet } });

/** Every place of a part that names the column gets the other one. */
export function renamed(part: Part, from: string, to: string): Part {
  const n = (c: string) => (plain(c) === plain(from) ? to : c);
  const where = <T extends { column: string }>(all: T[] | undefined) => all?.map((w) => ({ ...w, column: n(w.column) }));
  if (part.type === "note") return part;
  if (part.type === "table") return { ...part, columns: part.columns.map(n), ...(part.where ? { where: where(part.where) } : {}), ...(part.sort ? { sort: { ...part.sort, column: n(part.sort.column) } } : {}) };
  const figure = (f: typeof part.of) => ({ ...f, column: n(f.column), ...(f.where ? { where: where(f.where) } : {}), ...(f.by ? { by: n(f.by) } : {}), ...(f.less ? { less: n(f.less) } : {}) });
  const of = figure(part.of);
  return part.type === "chart" ? { ...part, of, ...(part.also ? { also: figure(part.also) } : {}), along: { ...part.along, column: n(part.along.column) } } : { ...part, of };
}

/** The board as it reads these tables, and a sentence for each change; no sentence: the board is as it was. */
export function repair(board: Board, tables: Table[]): { board: Board; told: string[] } {
  const told = new Set<string>(), read = { ...board.read };
  const parts = board.parts.map((old) => {
    let part = old;
    const wanted = columnsOf(part), sheet = sheetOf(part);
    if (!wanted.length) return part;
    let table = sheet === undefined ? tables.find((t) => t.headers.some((h) => plain(h) === plain(wanted[0]!))) ?? (tables.length === 1 ? tables[0] : undefined) : tables.find((t) => plain(t.name) === plain(sheet));
    if (!table && sheet !== undefined) {
      const heirs = tables.filter((t) => wanted.every((c) => t.headers.some((h) => plain(h) === plain(c))));
      if (heirs.length !== 1) return part;
      table = heirs[0]!;
      part = inSheet(part, table.name);
      told.add(`The sheet ${sheet} is now called ${table.name}: the board reads it.`);
    }
    if (!table) return part;
    const used = new Set(board.parts.flatMap(columnsOf).map(plain));
    for (const column of new Set(wanted)) {
      if (table.headers.some((h) => plain(h) === plain(column))) continue;
      // A heading the board already reads is not the heir of another.
      const heirs = table.headers.filter((h) => core(h) === core(column) && !used.has(plain(h)) && !otherMoney(column, h, board.currency ?? "₹"));
      if (!core(column) || heirs.length !== 1) continue;
      part = renamed(part, column, heirs[0]!);
      // The person's answers about the column go along with it.
      if (read[column]) read[heirs[0]!] = read[column]!;
      told.add(`The column ${column} is now called ${heirs[0]!}: the board reads it.`);
    }
    return part;
  });
  return told.size ? { board: { ...board, parts, ...(board.read ? { read } : {}) }, told: [...told] } : { board, told: [] };
}
