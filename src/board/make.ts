// A first board without any AI: the headings of the person's sheet are read, the ones that mean a date, an amount, a name and a state are guessed, and the
// person corrects the guess before the board is made. The guess is only a start; nothing is taken as true from a name.
import { amount, type Table } from "./read";
import type { Board, Figure, Kind, Part, Source } from "./spec";

export interface Roles { sheet: string; amount: string; date: string | null; name: string | null; status: string | null; balance: string | null }

const share = (table: Table, at: number, is: (row: number) => boolean): number => {
  let filled = 0, yes = 0;
  table.rows.slice(0, 500).forEach((row, i) => { if (row[at]!.value !== null) { filled++; if (is(i)) yes++; } });
  return filled ? yes / filled : 0;
};
const numbers = (t: Table, at: number) => share(t, at, (i) => typeof t.rows[i]![at]!.value === "number") >= 0.7;
const dates = (t: Table, at: number) => share(t, at, (i) => t.rows[i]![at]!.date !== undefined) >= 0.7;
const texts = (t: Table, at: number) => share(t, at, (i) => { const c = t.rows[i]![at]!; return typeof c.value === "string" && c.date === undefined && amount(c.value) === null; }) >= 0.7;

const first = (table: Table, fits: (at: number) => boolean, words: RegExp): string | null => {
  const named = table.headers.findIndex((h, at) => words.test(h) && fits(at));
  const at = named >= 0 ? named : table.headers.findIndex((_, i) => fits(i));
  return at < 0 ? null : table.headers[at]!;
};
const byName = (table: Table, fits: (at: number) => boolean, words: RegExp): string | null => {
  const at = table.headers.findIndex((h, i) => words.test(h) && fits(i));
  return at < 0 ? null : table.headers[at]!;
};

/** The sheet with the most rows that has a column of numbers; null when no sheet has one. */
export function guess(tables: Table[]): Roles | null {
  const table = [...tables].sort((a, b) => b.rows.length - a.rows.length).find((t) => t.headers.some((_, at) => numbers(t, at)));
  if (!table) return null;
  const number = (at: number) => numbers(table, at) && !/\b(id|no|number|sr|serial|year|phone|pin|qty|quantity)\b/i.test(table.headers[at]!);
  const value = first(table, number, /amount|total|value|sales|revenue|price|spent|expense|paid/i) ?? first(table, (at) => numbers(table, at), /./);
  if (value === null) return null;
  return {
    sheet: table.name, amount: value,
    date: first(table, (at) => dates(table, at), /date|due|month|on$/i),
    name: first(table, (at) => texts(table, at) && !/status|paid|state/i.test(table.headers[at]!), /name|customer|client|party|vendor|supplier|item|product|category|head/i),
    status: byName(table, (at) => texts(table, at), /status|state|paid|type/i),
    balance: byName(table, (at) => numbers(table, at), /balance/i),
  };
}

/** The values a status column has that mean "not paid yet". */
export function unpaid(tables: Table[], roles: Roles): string | null {
  const table = tables.find((t) => t.name === roles.sheet), at = table?.headers.indexOf(roles.status ?? "") ?? -1;
  if (!table || at < 0) return null;
  const found = table.rows.map((r) => r[at]!.value).find((v) => typeof v === "string" && /^(un ?paid|due|overdue|pending|open|not paid|outstanding)$/i.test(v.trim()));
  return typeof found === "string" ? found.trim() : null;
}

/** What came in, went out and is left, when the sheet says which is which: two columns for it, or one column with both signs (a minus, or Dr and Cr). */
function flowsOf(tables: Table[], roles: Roles): { into: Figure; out: Figure; left: Figure; group: string | null } | null {
  const table = tables.find((t) => t.name === roles.sheet)!, { sheet } = roles;
  const at = (words: RegExp) => table.headers.find((h, i) => words.test(h) && !/date|balance|limit|card|status|type/i.test(h) && numbers(table, i)) ?? null;
  const credit = at(/\bcredits?\b|\bdeposits?\b|money in|paid in|^received$|^in$|^cr\.?$/i), debit = at(/\bdebits?\b|\bwithdrawals?\b|money out|paid out|^spent$|^out$|^dr\.?$/i);
  const group = first(table, (i) => texts(table, i), /categor|group|head|^type$|tag/i);
  const grouped = group && /categor|group|head|^type$|tag/i.test(group) ? group : roles.name;
  if (credit && debit && credit !== debit) return { into: { sheet, column: credit, how: "sum" }, out: { sheet, column: debit, how: "sum" }, left: { sheet, column: credit, how: "sum", less: debit }, group: grouped };
  const i = table.headers.indexOf(roles.amount), signs = table.rows.map((r) => r[i]!.value).filter((v): v is number => typeof v === "number");
  if (!signs.some((v) => v > 0) || !signs.some((v) => v < 0)) return null;
  const only = (test: "above" | "below"): Figure => ({ sheet, column: roles.amount, how: "sum", where: [{ column: roles.amount, test, value: "0" }], ...(test === "below" ? { minus: true } : {}) });
  return { into: only("above"), out: only("below"), left: { sheet, column: roles.amount, how: "sum" }, group: grouped };
}

export function starter(kind: Kind, tables: Table[], roles: Roles, source: Source, id: string, title: string): Board {
  const { sheet, amount: column, date, name, status, balance } = roles;
  const parts: Part[] = [];
  const money = kind === "sheet" ? "plain" : "money";
  const owed = unpaid(tables, roles);
  const where = owed && status ? [{ column: status, test: "is" as const, value: owed }] : undefined;
  // Without dates the newest line cannot be told, so no balance is shown.
  if (kind === "money" && balance && date) parts.push({ type: "number", title: "In the bank", unit: money, of: { sheet, column: balance, how: "latest", by: date } });
  const flows = kind === "money" && !owed ? flowsOf(tables, roles) : null;
  if (flows) {
    const { into, out, left, group } = flows;
    parts.push({ type: "number", title: "Came in", unit: "money", of: into }, { type: "number", title: "Went out", unit: "money", of: out }, { type: "number", title: "Left over", unit: "money", of: left });
    if (group) parts.push({ type: "chart", title: "Where it goes", unit: "money", of: out, along: { column: group, step: "value" }, shape: "bars", last: 8 });
    if (date) parts.push({ type: "chart", title: "In and out by month", unit: "money", of: into, also: out, names: ["Came in", "Went out"], along: { column: date, step: "month" }, shape: "bars", last: 12 });
    parts.push({ type: "table", title: "Largest payments", sheet, columns: [name, date, out.column].filter((c, i, all): c is string => c !== null && all.indexOf(c) === i), where: out.minus ? out.where : [{ column: out.column, test: "above", value: "0" }], sort: { column: out.column, down: !out.minus }, rows: 5 });
    return { v: 1, id, title, kind, source, parts };
  }
  parts.push({ type: "number", title: kind === "business" ? "Sales in all" : `Total ${column}`, unit: money, of: { sheet, column, how: "sum" } });
  if (where) parts.push({ type: "number", title: kind === "sheet" ? `${column}, ${owed}` : "Owed to you", unit: money, of: { sheet, column, how: "sum", where } });
  parts.push({ type: "number", title: "How many", unit: "plain", of: { sheet, column, how: "count" } });
  if (kind !== "money") parts.push({ type: "number", title: `Average ${column}`, unit: money, of: { sheet, column, how: "average" } });
  if (date) parts.push({ type: "chart", title: `${column} by month`, unit: money, of: { sheet, column, how: "sum" }, along: { column: date, step: "month" }, shape: "bars", last: 12 });
  if (name) parts.push({ type: "chart", title: `${column} by ${name}`, unit: money, of: { sheet, column, how: "sum" }, along: { column: name, step: "value" }, shape: "bars", last: 12 });
  const columns = [name, date, column, status].filter((c): c is string => c !== null);
  parts.push({
    type: "table", title: where ? (kind === "sheet" ? `Rows that are ${owed}` : "Who owes") : "Largest rows", sheet, columns: columns.length ? columns : [column],
    ...(where ? { where } : {}), sort: where && date ? { column: date } : { column, down: true }, rows: 8,
  });
  return { v: 1, id, title, kind, source, parts };
}

/** What the chat is opened with when the person asks the AI for a board. */
export const askWords = (what: string): string => `Make a Surf board: ${what}
Write it as one JSON file called <short-name>.board.json in this folder. It may hold only this:
{"v":1,"id":"small-letters-and-dashes","title":"…","kind":"money|business|sheet","currency":"₹","source":{"type":"file","projectId":"PROJECT","path":"file.xlsx"},"parts":[…]}
A part is one of:
{"type":"number","title":"…","of":{"sheet":"…","column":"HEADER NAME","how":"sum|count|average|least|most|latest (latest needs by)","where":[{"column":"…","test":"is|is not|below|above|before today|from today|empty|filled","value":"…"}],"by":"date header, for latest"},"unit":"money|plain|percent","against":0}
{"type":"chart","title":"…","of":{…},"along":{"column":"…","step":"month|value"},"shape":"bars|line","last":12}
{"type":"table","title":"…","sheet":"…","columns":["…"],"where":[…],"sort":{"column":"…","down":true},"rows":8}
{"type":"note","title":"…","text":"…"}
Look at the real column headings first. No formulas. Do not change the data file.`;
