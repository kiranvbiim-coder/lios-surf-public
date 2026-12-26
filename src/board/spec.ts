// What a Surf board is: data, never code. A board names columns of a sheet by their header and says in a closed set of words what to do with them. A board that
// someone else wrote (the AI, a friend, an older version) goes through `checkBoard` like any stranger's file.

import type { HowRead } from "./read";

export const HOWS = ["sum", "count", "average", "least", "most", "latest"] as const;
export type How = (typeof HOWS)[number];
export const TESTS = ["is", "is not", "below", "above", "before today", "from today", "empty", "filled"] as const;
export type Test = (typeof TESTS)[number];
/** The tests that compare with something the board says. */
const WITH_VALUE: Test[] = ["is", "is not", "below", "above"];

export interface Where { column: string; test: Test; value?: string }
/** One number out of a sheet. `latest` is the one of the newest date in `by`; it is never taken from the order of the lines. */
export interface Figure { sheet?: string; column: string; how: How; where?: Where[]; by?: string; /** A sum less the sum of another column: left over. */ less?: string; /** Shown the other way round: what went out, written as minus in the sheet. */ minus?: boolean }
export type Unit = "money" | "plain" | "percent";
/** `wide`: the part takes two places of the row. */
export type Part = { wide?: boolean } & (
  | { type: "number"; title: string; of: Figure; unit?: Unit; /** What the number is measured against: a budget, a target. */ against?: number }
  | { type: "chart"; title: string; of: Figure; along: { column: string; step: "month" | "value" }; shape: "bars" | "line"; unit?: Unit; last?: number; /** A second bar beside the first, from the same sheet; `names` say which is which. */ also?: Figure; names?: string[] }
  | { type: "table"; title: string; sheet?: string; columns: string[]; where?: Where[]; sort?: { column: string; down?: boolean }; rows?: number }
  | { type: "note"; title: string; text: string });
export type Source = { type: "file"; projectId: string; path: string } | { type: "web"; url: string };
export const KINDS = ["money", "business", "sheet"] as const;
export type Kind = (typeof KINDS)[number];
export interface Board {
  v: 1; id: string; title: string; kind: Kind; currency?: string; source: Source; parts: Part[]; comment?: { text: string; at: number };
  /** The person's answers about columns that can be read two ways. */ read?: Record<string, HowRead>;
}

export const MOST_PARTS = 24;
export const boardId = (text: string): boolean => /^[a-z0-9][a-z0-9-]{0,63}$/.test(text);

class Wrong extends Error {}
const columns = (v: unknown): Record<string, HowRead> | undefined => {
  if (v === undefined) return undefined;
  const all = object(v, "read", Object.keys((v ?? {}) as object));
  return Object.fromEntries(Object.entries(all).slice(0, 50).map(([column, raw]) => {
    const r = object(raw, `read: ${column.slice(0, 40)}`, ["decimal", "dates", "leave"]);
    return [column, given<HowRead>({ decimal: r.decimal === undefined ? undefined : one(r.decimal, [".", ","] as const, "read: decimal"), dates: r.dates === undefined ? undefined : one(r.dates, ["dmy", "mdy"] as const, "read: dates"), leave: r.leave === undefined ? undefined : list(r.leave, "read: leave", 0, 100).map((l) => words(l, "read: a line to leave out", 300)) })];
  }));
};
const no = (why: string): never => { throw new Wrong(why); };

type Loose = Record<string, unknown>;
const object = (v: unknown, at: string, keys: readonly string[]): Loose => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return no(`${at} is not a list of named values`);
  for (const key of Object.keys(v)) if (!keys.includes(key)) no(`${at}: "${key.slice(0, 40)}" is not something a board has`);
  return v as Loose;
};
const words = (v: unknown, at: string, most = 120): string => (typeof v === "string" && v.trim() !== "" && v.length <= most ? v : no(`${at} has to be words, at most ${most} letters`));
const number = (v: unknown, at: string): number => (typeof v === "number" && Number.isFinite(v) ? v : no(`${at} has to be a number`));
const one = <T extends string>(v: unknown, of: readonly T[], at: string): T => (of.includes(v as T) ? (v as T) : no(`${at} has to be one of: ${of.join(", ")}`));
const list = (v: unknown, at: string, least: number, most: number): unknown[] => (Array.isArray(v) && v.length >= least && v.length <= most ? v : no(`${at} has to be a list of ${least} to ${most}`));
const count = (v: unknown, at: string, most: number): number => { const n = number(v, at); return Number.isInteger(n) && n >= 1 && n <= most ? n : no(`${at} has to be a whole number from 1 to ${most}`); };
/** Only the values that are there, so that a checked board reads like the written one. */
const given = <T extends object>(whole: T): T => Object.fromEntries(Object.entries(whole).filter(([, v]) => v !== undefined)) as T;

const where = (v: unknown, at: string): Where[] | undefined => v === undefined ? undefined : list(v, at, 0, 6).map((raw, i) => {
  const w = object(raw, `${at} ${i + 1}`, ["column", "test", "value"]), test = one(w.test, TESTS, `${at} ${i + 1}: test`);
  return given<Where>({ column: words(w.column, `${at} ${i + 1}: column`), test, value: WITH_VALUE.includes(test) ? words(w.value, `${at} ${i + 1}: value`) : undefined });
});

const figure = (v: unknown, at: string): Figure => {
  const f = object(v, at, ["sheet", "column", "how", "where", "by", "less", "minus"]);
  if (f.how === "latest" && f.by === undefined) no(`${at}: "latest" needs "by", the column with the dates`);
  return given<Figure>({
    sheet: f.sheet === undefined ? undefined : words(f.sheet, `${at}: sheet`), column: words(f.column, `${at}: column`), how: one(f.how, HOWS, `${at}: how`),
    where: where(f.where, `${at}: where`), by: f.by === undefined ? undefined : words(f.by, `${at}: by`),
    less: f.less === undefined ? undefined : f.how === "sum" ? words(f.less, `${at}: less`) : no(`${at}: "less" goes with "sum" only`), minus: f.minus === undefined ? undefined : f.minus === true,
  });
};

const UNITS: readonly Unit[] = ["money", "plain", "percent"];
const unit = (v: unknown, at: string): Unit | undefined => (v === undefined ? undefined : one(v, UNITS, at));

function part(v: unknown, at: string): Part {
  const wide = (v as Loose | null)?.wide;
  if (wide !== undefined && typeof wide !== "boolean") no(`${at}: wide has to be true or false`);
  const made = plainPart(v, at);
  return typeof wide === "boolean" ? { ...made, wide } : made;
}
function plainPart(v: unknown, at: string): Part {
  const type = one((v as Loose | null)?.type, ["number", "chart", "table", "note"], `${at}: type`);
  if (type === "number") {
    const p = object(v, at, ["type", "title", "of", "unit", "against", "wide"]);
    return given<Part>({ type, title: words(p.title, `${at}: title`), of: figure(p.of, `${at}: of`), unit: unit(p.unit, `${at}: unit`), against: p.against === undefined ? undefined : number(p.against, `${at}: against`) });
  }
  if (type === "chart") {
    const p = object(v, at, ["type", "title", "of", "along", "shape", "unit", "last", "wide", "also", "names"]), along = object(p.along, `${at}: along`, ["column", "step"]);
    return given<Part>({
      type, title: words(p.title, `${at}: title`), of: figure(p.of, `${at}: of`), shape: one(p.shape, ["bars", "line"], `${at}: shape`), unit: unit(p.unit, `${at}: unit`),
      along: { column: words(along.column, `${at}: along column`), step: one(along.step, ["month", "value"], `${at}: step`) }, last: p.last === undefined ? undefined : count(p.last, `${at}: last`, 36),
      also: p.also === undefined ? undefined : figure(p.also, `${at}: also`), names: p.names === undefined ? undefined : list(p.names, `${at}: names`, 2, 2).map((n) => words(n, `${at}: name`, 40)),
    });
  }
  if (type === "table") {
    const p = object(v, at, ["type", "title", "sheet", "columns", "where", "sort", "rows", "wide"]);
    const sort = p.sort === undefined ? undefined : object(p.sort, `${at}: sort`, ["column", "down"]);
    return given<Part>({
      type, title: words(p.title, `${at}: title`), sheet: p.sheet === undefined ? undefined : words(p.sheet, `${at}: sheet`),
      columns: list(p.columns, `${at}: columns`, 1, 8).map((c, i) => words(c, `${at}: column ${i + 1}`)), where: where(p.where, `${at}: where`),
      sort: sort && given({ column: words(sort.column, `${at}: sort column`), down: sort.down === undefined ? undefined : sort.down === true }),
      rows: p.rows === undefined ? undefined : count(p.rows, `${at}: rows`, 100),
    });
  }
  const p = object(v, at, ["type", "title", "text", "wide"]);
  return { type, title: words(p.title, `${at}: title`), text: words(p.text, `${at}: text`, 1000) };
}

function source(v: unknown): Source {
  const type = one((v as Loose | null)?.type, ["file", "web"], "source: type");
  if (type === "file") {
    const s = object(v, "source", ["type", "projectId", "path"]), path = words(s.path, "source: path", 500);
    if (/^([/\\]|[A-Za-z]:)/.test(path) || path.split(/[/\\]/).includes("..")) no("source: path has to stay inside the folder");
    return { type, projectId: words(s.projectId, "source: folder"), path };
  }
  const s = object(v, "source", ["type", "url"]), url = words(s.url, "source: address", 1000);
  if (!/^https:\/\/[^\s]+$/.test(url)) no("source: the address has to begin with https://");
  return { type, url };
}

/** The board, or in words what is wrong with it. */
export function checkBoard(value: unknown): Board | string {
  try {
    const b = object(value, "board", ["v", "id", "title", "kind", "currency", "source", "parts", "comment", "read"]);
    if (b.v !== 1) no("board: this board is of another version of LiOS-Surf");
    const id = words(b.id, "board: id", 64);
    if (!boardId(id)) no("board: id has to be small letters, numbers and dashes");
    const comment = b.comment === undefined ? undefined : object(b.comment, "comment", ["text", "at"]);
    return given<Board>({
      v: 1, id, title: words(b.title, "board: title", 80), kind: one(b.kind, KINDS, "board: kind"), currency: b.currency === undefined ? undefined : words(b.currency, "board: currency", 4),
      source: source(b.source), parts: list(b.parts, "board: parts", 1, MOST_PARTS).map((p, i) => part(p, `part ${i + 1}`)),
      comment: comment && { text: words(comment.text, "comment: text", 2000), at: number(comment.at, "comment: at") }, read: columns(b.read),
    });
  } catch (error) {
    if (error instanceof Wrong) return error.message;
    throw error;
  }
}
